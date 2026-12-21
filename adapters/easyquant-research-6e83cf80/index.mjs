const ADAPTER_ID = 'easyquant-research-6e83cf80';
const MARKET_BY_TYPE = { stock: 'cn_stock', etf: 'cn_etf' };
const CODE_KEYS = ['code', 'symbol', 'ts_code', 'tsCode', 'ticker', 'security_code'];
const REF_KEYS = ['code', 'market', 'condition', 'rank_by', 'rank_order', 'date', 'top_n', 'limit'];
const MAX_POLLS = 20;

function invalidRef(message = '无效的对象地址') {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function resultText(res) {
  const content = res && res.content;
  if (Array.isArray(content) && content[0] && typeof content[0].text === 'string') {
    return content[0].text;
  }
  return '';
}

function authLike(text) {
  return /401|login|unauthor|forbidden|登录|鉴权|未授权/i.test(text);
}

function resultError(res) {
  const text = resultText(res) || '上游工具调用失败';
  const err = new Error(text);
  if (authLike(text)) err.code = 'OBJECT_AUTH_REQUIRED';
  return err;
}

function decodeResult(res) {
  if (!res) throw new Error('上游无响应');
  if (res.isError) throw resultError(res);
  if (res.structuredContent && typeof res.structuredContent === 'object') {
    return res.structuredContent;
  }
  const text = resultText(res);
  if (!text) throw new Error('上游返回空结果');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('上游返回不是 JSON');
  }
  if (!data || typeof data !== 'object') throw new Error('上游返回不是对象');
  return data;
}

async function callUpstream(ctx, source, args) {
  return decodeResult(await ctx.mcp.call(source, args));
}

function statusOf(doc) {
  return String((doc && doc.status) || '').toUpperCase();
}

function isPending(doc) {
  const status = statusOf(doc);
  return status === 'RUNNING' || status === 'QUEUED';
}

function jobFailure(doc) {
  const error = doc && doc.error;
  if (typeof error === 'string' && error) return error;
  return error ? JSON.stringify(error) : '上游异步任务失败';
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function pollDelay(doc) {
  const seconds = Number(doc && doc.retry_after_seconds);
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 1;
  return Math.min(5000, Math.max(500, safe * 1000));
}

async function pollJob(doc, ctx, signal) {
  const jobId = doc.job_id || doc.jobId;
  if (!jobId) throw new Error('上游任务缺少 job_id');
  await sleep(pollDelay(doc));
  if (signal && signal.aborted) throw Object.assign(new Error('操作已取消'), { code: 'ABORTED' });
  const job = await callUpstream(ctx, 'easyquant_job', { job_id: String(jobId) });
  if (statusOf(job) === 'FAILED') throw new Error(jobFailure(job));
  return job;
}

function unwrapJob(doc) {
  if (statusOf(doc) === 'SUCCEEDED' && doc.result && typeof doc.result === 'object') {
    return doc.result;
  }
  return doc;
}

async function runScreen(args, ctx, signal) {
  let doc = await callUpstream(ctx, 'easyquant_screen', args);
  for (let i = 0; i < MAX_POLLS && isPending(doc); i += 1) {
    doc = await pollJob(doc, ctx, signal);
  }
  if (isPending(doc)) throw new Error('筛选任务仍在运行，请稍后重试');
  if (statusOf(doc) === 'FAILED') throw new Error(jobFailure(doc));
  return unwrapJob(doc);
}

function rowCode(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return '';
  for (const key of CODE_KEYS) {
    const value = row[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return '';
}

function isRow(value) {
  return Boolean(rowCode(value));
}

function collectRowArrays(node, out, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 6) return;
  if (Array.isArray(node)) {
    const rows = node.filter(isRow);
    if (rows.length) {
      out.push(rows);
      return;
    }
    for (const value of node) collectRowArrays(value, out, depth + 1);
    return;
  }
  for (const value of Object.values(node)) collectRowArrays(value, out, depth + 1);
}

function extractRows(doc) {
  const groups = [];
  collectRowArrays(doc, groups);
  if (!groups.length) return [];
  return groups.reduce((best, rows) => (rows.length > best.length ? rows : best), groups[0]);
}

function rowSummary(row) {
  let body;
  try {
    body = JSON.stringify(row);
  } catch {
    body = rowCode(row);
  }
  const text = String(body || '').replace(/\s+/g, ' ').trim();
  return text.length > 800 ? `${text.slice(0, 800)}…` : text;
}

function parseRefCode(q) {
  const code = (q.get('code') || '').trim();
  if (!/^[A-Za-z0-9._-]{1,32}$/.test(code)) throw invalidRef('缺少或非法的 code');
  return code;
}

function parseRefText(q) {
  const condition = (q.get('condition') || '').trim();
  if (!condition) throw invalidRef('缺少 condition');
  return condition;
}

function parseRefMarket(type, q) {
  const market = q.get('market') || MARKET_BY_TYPE[type];
  if (market !== MARKET_BY_TYPE[type]) throw invalidRef('market 与对象类型不匹配');
  return market;
}

function parseRefRank(q, params) {
  const rankBy = (q.get('rank_by') || '').trim();
  if (rankBy) params.rank_by = rankBy;
  const order = (q.get('rank_order') || '').trim();
  if (order) {
    if (order !== 'asc' && order !== 'desc') throw invalidRef('rank_order 只能是 asc 或 desc');
    params.rank_order = order;
  }
  const date = (q.get('date') || '').trim();
  if (date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw invalidRef('date 格式应为 YYYY-MM-DD');
    params.date = date;
  }
}

function parseRefLimit(q, params, key) {
  if (!q.has(key)) return;
  const value = Number(q.get(key));
  if (!Number.isInteger(value) || value < 1 || value > 1000) {
    throw invalidRef(`${key} 应为 1-1000 的整数`);
  }
  params[key] = value;
}

function parseAddress(address) {
  const match = /^(stock|etf)=(.+)$/.exec(String(address || ''));
  if (!match) throw invalidRef('地址应形如 stock=... 或 etf=...');
  const query = new URLSearchParams(match[2]);
  const allowed = new Set(REF_KEYS);
  for (const key of query.keys()) {
    if (!allowed.has(key)) throw invalidRef(`不支持的地址参数 ${key}`);
  }
  const type = match[1];
  const params = {
    type,
    code: parseRefCode(query),
    market: parseRefMarket(type, query),
    condition: parseRefText(query),
  };
  parseRefRank(query, params);
  parseRefLimit(query, params, 'top_n');
  parseRefLimit(query, params, 'limit');
  return params;
}

function buildScreenArgs(params) {
  const args = { market: params.market, condition: params.condition };
  for (const key of ['rank_by', 'rank_order', 'date']) {
    if (params[key]) args[key] = params[key];
  }
  for (const key of ['top_n', 'limit']) {
    if (params[key]) args[key] = params[key];
  }
  return args;
}

function makeRef(type, params, code) {
  const query = new URLSearchParams();
  query.set('code', code);
  for (const key of REF_KEYS.slice(1)) {
    if (params[key] !== undefined && params[key] !== null && params[key] !== '') {
      query.set(key, String(params[key]));
    }
  }
  return `${ADAPTER_ID}@${type}=${query.toString()}`;
}

function parseSearchQuery(input) {
  let text = String(input || '').trim();
  let type = 'stock';
  if (/^etf\s*:/i.test(text)) {
    type = 'etf';
    text = text.replace(/^etf\s*:/i, '').trim();
  } else if (/^stock\s*:/i.test(text)) {
    type = 'stock';
    text = text.replace(/^stock\s*:/i, '').trim();
  }
  if (!text) throw new Error('查询不能为空；请使用 EasyQuant 条件表达式，可加 stock: 或 etf: 前缀');
  return { type, market: MARKET_BY_TYPE[type], condition: text };
}

function recallLimit(options) {
  const value = Number(options && options.recallLimit);
  if (!Number.isFinite(value) || value < 1) return 10;
  return Math.min(1000, Math.floor(value));
}

function asBusinessError(err) {
  const error = err instanceof Error ? err : new Error(String(err));
  if (!error.code && authLike(error.message)) error.code = 'OBJECT_AUTH_REQUIRED';
  return error;
}

export async function resolve(address, { signal } = {}, ctx) {
  let params;
  try {
    params = parseAddress(address);
    const doc = await runScreen(buildScreenArgs(params), ctx, signal);
    const rows = extractRows(doc);
    const wanted = params.code.toUpperCase();
    const row = rows.find((item) => rowCode(item).toUpperCase() === wanted);
    if (!row) throw Object.assign(new Error(`结果中未找到 ${params.code}`), { code: 'OBJECT_NOT_FOUND' });
    return { type: params.type, data: { ...row, market: params.market, code: rowCode(row) } };
  } catch (err) {
    throw asBusinessError(err);
  }
}

export const engine = {
  id: 'gateway.search:easyquant-research-6e83cf80',
  group: 'gateway.search',
  name: 'easyquant-research-6e83cf80',
  displayName: 'EasyQuant 条件选股',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        '(pe_ttm > 0) * (pe_ttm < 15) * (dv_ttm > 3)',
        'etf: MA(amount, 20) > 1e8',
      ],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options = {}, ctx) {
      const started = Date.now();
      try {
        const parsed = parseSearchQuery(query);
        const take = recallLimit(options);
        const params = {
          market: parsed.market,
          condition: parsed.condition,
          limit: Math.min(1000, Math.max(10, take)),
        };
        const doc = await runScreen(buildScreenArgs(params), ctx, options.signal);
        const rows = extractRows(doc).slice(0, take);
        const results = rows.map((row) => ({
          ref: makeRef(parsed.type, params, rowCode(row)),
          text: rowSummary(row),
        }));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (err) {
        const error = asBusinessError(err);
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error.message || 'EasyQuant 搜索失败' },
        };
      }
    },
  },
};
