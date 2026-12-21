const ADAPTER = 'com-howtobuyetf-etf-data-376f9b99';
const TICKER_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;
const CONTROL_RE = /[\u0000-\u001f\u007f]/;
const KINDS = new Set(['etf', 'metric', 'profile']);
const AUTH_RE = /unauthori[sz]ed|forbidden|api.?key|invalid.?token|401|403|认证|凭据/i;
const NOT_FOUND_RE = /not found|no such|unknown ticker|unknown issuer|404/i;

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function apiFail(message) {
  return fail('OBJECT_UPSTREAM_ERROR', message);
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function clean(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function ref(kind, key) {
  return `${ADAPTER}@${kind}=${encodeURIComponent(key)}`;
}

function textOf(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const part = content.find((item) => item && item.type === 'text' && typeof item.text === 'string');
  return part ? part.text : '';
}

function errorFromTool(result) {
  const message = clean(textOf(result)).slice(0, 500) || '上游工具调用失败';
  if (AUTH_RE.test(message)) return fail('OBJECT_AUTH_REQUIRED', message);
  if (NOT_FOUND_RE.test(message)) return fail('OBJECT_NOT_FOUND', message);
  return fail('OBJECT_UPSTREAM_ERROR', message);
}

function decodeResult(result) {
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = textOf(result);
  if (!text) throw apiFail('上游返回空响应');
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw apiFail('上游响应不是合法 JSON');
  }
}

async function callTool(ctx, name, args) {
  const result = await ctx.mcp.call(name, args);
  if (!result || typeof result !== 'object') throw apiFail('上游未返回有效响应');
  if (result.isError) throw errorFromTool(result);
  return decodeResult(result);
}

function unwrapRecord(payload, keys) {
  let row = payload;
  if (isObject(payload)) {
    for (const key of keys) {
      if (isObject(payload[key])) {
        row = payload[key];
        break;
      }
    }
  }
  if (!isObject(row)) throw apiFail('上游对象响应格式异常');
  return row;
}

function assertTicker(row, expected) {
  const actual = clean(row.ticker) || clean(row.symbol);
  if (actual && actual.toUpperCase() !== expected.toUpperCase()) {
    throw fail('OBJECT_NOT_FOUND', `未找到 ETF：${expected}`);
  }
}

function etfLinks(ticker, row) {
  const links = {
    metric: {
      ref: ref('metric', ticker),
      text: `${ticker} 业绩与风险指标`
    }
  };
  const issuer = clean(row.issuer);
  if (issuer) {
    links.profile = {
      ref: ref('profile', issuer),
      text: `${issuer} 发行人档案`
    };
  }
  return links;
}

async function readEtf(ticker, ctx) {
  const payload = await callTool(ctx, 'get_etf', { ticker });
  const row = unwrapRecord(payload, ['etf', 'data', 'item']);
  assertTicker(row, ticker);
  if (!row.ticker && !row.name && !row.isin) {
    throw fail('OBJECT_NOT_FOUND', `未找到 ETF：${ticker}`);
  }
  const actual = clean(row.ticker) || ticker;
  return { type: 'etf', data: row, links: etfLinks(actual, row) };
}

async function readMetric(ticker, ctx) {
  const payload = await callTool(ctx, 'get_etf_performance', { ticker });
  const row = unwrapRecord(payload, ['metrics', 'performance', 'data', 'item']);
  assertTicker(row, ticker);
  if (Object.keys(row).length === 0) {
    throw fail('OBJECT_NOT_FOUND', `未找到 ETF 指标：${ticker}`);
  }
  const actual = clean(row.ticker) || ticker;
  return {
    type: 'metric',
    data: row,
    links: {
      etf: {
        ref: ref('etf', actual),
        text: `${actual} 基金档案`
      }
    }
  };
}

function profileName(row) {
  for (const key of ['name', 'issuer', 'issuer_name', 'title']) {
    const value = row?.[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function normalizeName(value) {
  return clean(value).toLowerCase();
}

function profileCandidates(payload) {
  if (Array.isArray(payload)) return payload.filter(isObject);
  if (!isObject(payload)) return [];
  for (const key of ['issuers', 'results', 'items']) {
    if (Array.isArray(payload[key])) return payload[key].filter(isObject);
  }
  if (Array.isArray(payload.data)) return payload.data.filter(isObject);
  for (const key of ['issuer', 'profile', 'data', 'item']) {
    const value = payload[key];
    if (isObject(value)) return [isObject(value.issuer) ? value.issuer : value];
  }
  return [payload];
}

function pickProfile(payload, requested) {
  const want = normalizeName(requested);
  const matches = profileCandidates(payload).filter(
    (item) => normalizeName(profileName(item)) === want
  );
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    throw fail('OBJECT_AMBIGUOUS', `发行人名称不唯一：${requested}`);
  }
  throw fail('OBJECT_NOT_FOUND', `未找到发行人：${requested}`);
}

async function readProfile(issuer, ctx) {
  const payload = await callTool(ctx, 'get_issuer', { issuer });
  const row = pickProfile(payload, issuer);
  return { type: 'profile', data: row };
}

function decodeKey(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw fail('OBJECT_INVALID_REF', '对象地址中的标识不是合法编码');
  }
}

function validateKey(kind, key) {
  if (!key || key.length > 160 || CONTROL_RE.test(key)) {
    throw fail('OBJECT_INVALID_REF', '对象地址缺少合法标识');
  }
  if ((kind === 'etf' || kind === 'metric') && !TICKER_RE.test(key)) {
    throw fail('OBJECT_INVALID_REF', 'ETF 代码格式无效');
  }
}

function parseAddress(address) {
  if (typeof address !== 'string') {
    throw fail('OBJECT_INVALID_REF', '对象地址必须是字符串');
  }
  const index = address.indexOf('=');
  if (index < 1) throw fail('OBJECT_INVALID_REF', '对象地址缺少类型与标识');
  const kind = address.slice(0, index);
  if (!KINDS.has(kind)) throw fail('OBJECT_INVALID_REF', `未知对象类型：${kind}`);
  const key = decodeKey(address.slice(index + 1));
  validateKey(kind, key);
  return { kind, key };
}

export async function resolve(address, { signal, version } = {}, ctx) {
  const { kind, key } = parseAddress(address);
  if (kind === 'etf') return readEtf(key, ctx);
  if (kind === 'metric') return readMetric(key, ctx);
  return readProfile(key, ctx);
}

function searchRows(payload) {
  if (Array.isArray(payload)) return payload;
  if (!isObject(payload)) return null;
  for (const key of ['data', 'items', 'results', 'etfs']) {
    const value = payload[key];
    if (Array.isArray(value)) return value;
    if (isObject(value)) {
      for (const inner of ['items', 'results', 'etfs']) {
        if (Array.isArray(value[inner])) return value[inner];
      }
    }
  }
  return null;
}

function formatValue(value, suffix) {
  if (value === null || value === undefined || value === '') return '—';
  return `${value}${suffix}`;
}

function toCandidate(row) {
  if (!isObject(row)) return null;
  const ticker = clean(row.ticker);
  if (!ticker || !TICKER_RE.test(ticker)) return null;
  const name = clean(row.name) || '未命名 ETF';
  const parts = [`${ticker} · ${name}`];
  if (clean(row.exchange)) parts.push(clean(row.exchange));
  if (clean(row.currency)) parts.push(clean(row.currency));
  parts.push(`TER ${formatValue(row.ter, '%')}`);
  parts.push(`AUM ${formatValue(row.aum_usd, '')}`);
  return {
    ref: ref('etf', ticker),
    text: parts.join(' · ').replace(/\s+/g, ' ').trim()
  };
}

function resultLimit(value) {
  if (!Number.isFinite(value) || value <= 0) return Infinity;
  return Math.floor(value);
}

function toResults(rows, recallLimit) {
  const max = resultLimit(recallLimit);
  const seen = new Set();
  const results = [];
  for (const row of rows) {
    const item = toCandidate(row);
    if (!item || seen.has(item.ref)) continue;
    seen.add(item.ref);
    results.push(item);
    if (results.length >= max) break;
  }
  return results;
}

function normalizeQuery(query) {
  const value = clean(query);
  if (!value) throw apiFail('查询不能为空');
  return value;
}

export const engine = {
  id: 'gateway.search:etf',
  group: 'gateway.search',
  name: 'etf',
  displayName: 'HowToBuyETF ETF 搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Vanguard S&P 500 ETF', 'UCITS S&P 500']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = normalizeQuery(query);
        const payload = await callTool(ctx, 'search_etfs', { query: q });
        const rows = searchRows(payload);
        if (!rows) throw apiFail('上游搜索响应缺少结果数组');
        const results = toResults(rows, options?.recallLimit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: 'api',
            message: clean(error?.message) || '搜索失败'
          }
        };
      }
    }
  }
};
