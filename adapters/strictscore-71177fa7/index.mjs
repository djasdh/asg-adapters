const ADAPTER_ID = 'strictscore-71177fa7';
const ENGINE_NAME = 'strictscore-71177fa7';
const OBJECT_TYPES = new Set(['coin', 'pillar', 'scenario', 'quantum', 'market', 'news']);
const LOCALES = new Set(['en', 'fr', 'de', 'es', 'pt', 'ko', 'ja', 'id', 'tr', 'vi']);
const NO_PARAMS = new Set();
const NEWS_PARAMS = new Set(['days', 'limit']);
const SLUG_READERS = {
  pillar: { tool: 'get_pillar_evidence' },
  scenario: { tool: 'get_price_scenarios' },
  quantum: { tool: 'get_quantum_readiness' }
};
const AUTH_PATTERN = /401|403|unauthor|api[_ -]?key|\bbearer\b|forbidden|subscription|\bplan\b|Pro or Enterprise|MCP tool access|quota/i;
const NOT_FOUND_PATTERN = /404|not found|no analysis|unknown slug|invalid slug|not covered/i;

function codedError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function invalid(message = '对象地址无效') {
  return codedError('OBJECT_INVALID_REF', message);
}

function decodePart(raw, label) {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw invalid(`${label}编码无效`);
  }
}

function parseQuery(query) {
  const params = {};
  if (!query) return params;
  for (const pair of query.split('&')) {
    const eq = pair.indexOf('=');
    if (eq < 1) throw invalid('查询参数格式无效');
    const key = decodePart(pair.slice(0, eq), '参数名');
    if (Object.hasOwn(params, key)) throw invalid('查询参数重复');
    params[key] = decodePart(pair.slice(eq + 1), '参数值');
  }
  return params;
}

function parseAddress(address) {
  if (typeof address !== 'string') throw invalid();
  if (!address) throw invalid();
  const mark = address.indexOf('?');
  const head = mark < 0 ? address : address.slice(0, mark);
  const query = mark < 0 ? '' : address.slice(mark + 1);
  const eq = head.indexOf('=');
  if (eq < 1) throw invalid();
  const type = head.slice(0, eq);
  const value = decodePart(head.slice(eq + 1), '对象标识');
  if (!OBJECT_TYPES.has(type)) throw invalid('未知对象类型');
  if (!value) throw invalid('对象标识不能为空');
  if (value.length > 100) throw invalid('对象标识超过 100 个字符');
  return { type, value, params: parseQuery(query) };
}

function ensureParams(params, allowed) {
  for (const key of Object.keys(params)) {
    if (!allowed.has(key)) throw invalid(`不支持的查询参数：${key}`);
  }
  return params;
}

function makeRef(type, value) {
  return `${ADAPTER_ID}@${type}=${encodeURIComponent(value)}`;
}

function link(type, value, text) {
  return { ref: makeRef(type, value), text };
}

function coinLinks(slug) {
  return {
    pillar_evidence: link('pillar', slug, '六项支柱评分与日期化依据'),
    price_scenarios: link('scenario', slug, '12 个月价格与周期高点情景'),
    quantum_readiness: link('quantum', slug, '该资产的抗量子准备评估'),
    coin_news: link('news', slug, '该资产的近期精选新闻')
  };
}

async function readCoin(target, ctx) {
  const params = ensureParams(target.params, new Set(['locale']));
  const args = { slug: target.value };
  if (params.locale !== undefined) {
    if (!LOCALES.has(params.locale)) throw invalid('locale 不在上游支持的语言列表中');
    args.locale = params.locale;
  }
  const data = await callTool(ctx, 'get_coin_analysis', args);
  return { type: 'coin', data, links: coinLinks(target.value) };
}

async function readSlugObject(target, ctx) {
  ensureParams(target.params, NO_PARAMS);
  const spec = SLUG_READERS[target.type];
  const data = await callTool(ctx, spec.tool, { slug: target.value });
  return {
    type: target.type,
    data,
    links: { coin: link('coin', target.value, '该资产的完整 StrictScore 分析') }
  };
}

async function readMarket(target, ctx) {
  ensureParams(target.params, NO_PARAMS);
  if (target.value !== 'current') throw invalid('市场健康对象仅支持 market=current');
  const data = await callTool(ctx, 'get_market_health', {});
  return { type: 'market', data };
}

function addIntParam(args, key, raw, min, max) {
  if (raw === undefined) return;
  if (!/^\d+$/.test(raw)) throw invalid(`${key} 必须是整数`);
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) throw invalid(`${key} 必须是安全整数`);
  if (value < min || value > max) throw invalid(`${key} 必须在 ${min}–${max} 之间`);
  args[key] = value;
}

async function readNews(target, ctx) {
  const params = ensureParams(target.params, NEWS_PARAMS);
  const args = { slug: target.value };
  addIntParam(args, 'days', params.days, 1, 90);
  addIntParam(args, 'limit', params.limit, 1, 50);
  const data = await callTool(ctx, 'get_coin_news', args);
  return {
    type: 'news',
    data,
    links: { coin: link('coin', target.value, '该资产的完整 StrictScore 分析') }
  };
}

export async function resolve(address, { signal, version }, ctx) {
  const target = parseAddress(address);
  if (target.type === 'coin') return readCoin(target, ctx);
  if (target.type === 'market') return readMarket(target, ctx);
  if (target.type === 'news') return readNews(target, ctx);
  return readSlugObject(target, ctx);
}

function errorMessage(err) {
  if (err instanceof Error) {
    if (err.message) return err.message;
  }
  return String(err ?? '未知错误');
}

function upstreamFailure(message) {
  const text = String(message || '上游工具返回错误');
  if (AUTH_PATTERN.test(text)) {
    return codedError('OBJECT_AUTH_REQUIRED', `StrictScore 需要有效的 Pro 或 Enterprise 密钥，或当前密钥无权读取：${text}`);
  }
  if (NOT_FOUND_PATTERN.test(text)) {
    return codedError('OBJECT_NOT_FOUND', `StrictScore 未找到该对象：${text}`);
  }
  return codedError('UPSTREAM_ERROR', text);
}

function errorText(result) {
  if (Array.isArray(result.content)) {
    const parts = result.content
      .filter((item) => item && typeof item.text === 'string')
      .map((item) => item.text);
    if (parts.length) return parts.join(' ').replace(/\s+/g, ' ').trim();
  }
  return typeof result.message === 'string' ? result.message : '上游工具返回错误';
}

function payload(result) {
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  if (!Array.isArray(result.content)) return null;
  const block = result.content.find((item) => item && item.type === 'text' && typeof item.text === 'string');
  if (!block) return null;
  try {
    return JSON.parse(block.text);
  } catch {
    return null;
  }
}

async function callTool(ctx, name, args) {
  let result;
  try {
    result = await ctx.mcp.call(name, args);
  } catch (err) {
    throw upstreamFailure(errorMessage(err));
  }
  if (!result || typeof result !== 'object') throw codedError('UPSTREAM_ERROR', '上游未返回有效响应');
  if (result.isError) throw upstreamFailure(errorText(result));
  const data = payload(result);
  if (data === null || data === undefined) throw codedError('UPSTREAM_ERROR', '上游响应缺少可解析的结构化数据');
  return data;
}

function searchArgs(query, options) {
  if (options?.signal?.aborted) throw new Error('搜索已取消');
  const text = typeof query === 'string' ? query.trim() : '';
  if (text.length < 1 || text.length > 64) throw new Error('query 长度需为 1–64 个字符');
  const requested = Number.isFinite(options?.recallLimit) ? Math.trunc(options.recallLimit) : 10;
  return { query: text, limit: Math.min(20, Math.max(1, requested)) };
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function coinEntry(node) {
  if (typeof node.slug !== 'string') return null;
  const slug = node.slug.trim();
  if (slug.length < 1) return null;
  if (slug.length > 100) return null;
  return { slug, row: node };
}

function pushAll(stack, array) {
  for (let i = array.length - 1; i >= 0; i -= 1) stack.push(array[i]);
}

function pushObjects(stack, node) {
  for (const value of Object.values(node)) {
    if (value !== null && typeof value === 'object') stack.push(value);
  }
}

function addCoinEntry(entries, seen, found) {
  if (seen.has(found.slug)) return;
  seen.add(found.slug);
  entries.push(found);
}

function coinRows(data) {
  const entries = [];
  const seen = new Set();
  const stack = [data];
  while (stack.length) {
    const node = stack.pop();
    if (Array.isArray(node)) {
      pushAll(stack, node);
      continue;
    }
    if (!isRecord(node)) continue;
    const found = coinEntry(node);
    if (found !== null) {
      addCoinEntry(entries, seen, found);
      continue;
    }
    pushObjects(stack, node);
  }
  return entries;
}

function singleLine(value) {
  let text;
  try {
    text = JSON.stringify(value);
  } catch {
    text = String(value);
  }
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  const content = flat || '{}';
  if (content.length <= 600) return content;
  return `${content.slice(0, 597)}...`;
}

function searchResult(entry) {
  return { ref: makeRef('coin', entry.slug), text: singleLine(entry.row) };
}

async function runSearch(query, options, ctx) {
  const started = Date.now();
  try {
    const args = searchArgs(query, options);
    const data = await callTool(ctx, 'search_coins', args);
    if (options?.signal?.aborted) throw new Error('搜索已取消');
    const results = coinRows(data).slice(0, args.limit).map(searchResult);
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: errorMessage(err) }
    };
  }
}

export const engine = {
  id: `gateway.search:${ENGINE_NAME}`,
  group: 'gateway.search',
  name: ENGINE_NAME,
  displayName: 'StrictScore 加密资产',
  capabilities: () => [
    { category: 'general', requiresQuery: true, examples: ['BTC', 'Ethereum', 'Starknet'] }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      return runSearch(query, options, ctx);
    }
  }
};
