const ADAPTER_ID = 'comunicate-eu-a33c57f2';
const DEFAULT_LIMIT = 10;
const MAX_PUBLIC_LIMIT = 20;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function cleanText(value, max = 240) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.slice(0, max);
}

function parseAddress(address) {
  if (typeof address !== 'string') throw fail('地址必须是字符串', 'OBJECT_INVALID_REF');
  const sep = address.indexOf('=');
  if (sep <= 0 || sep === address.length - 1) throw fail('未知地址', 'OBJECT_INVALID_REF');
  return { type: address.slice(0, sep), value: address.slice(sep + 1) };
}

function errorText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content
    .map((block) => (typeof block?.text === 'string' ? block.text : ''))
    .filter(Boolean)
    .join(' ');
  return cleanText(text || '上游工具返回错误', 500);
}

function errorCode(message) {
  return /auth|401|unauthor/i.test(message) ? 'OBJECT_AUTH_REQUIRED' : undefined;
}

function parseTextJson(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  const block = blocks.find((part) => part?.type === 'text' && typeof part.text === 'string');
  if (!block) throw new Error('上游没有返回文本 JSON');
  return JSON.parse(block.text);
}

function decodeResult(result) {
  if (result?.isError) {
    const message = errorText(result);
    throw fail(message, errorCode(message));
  }
  const data = result?.structuredContent ?? parseTextJson(result);
  if (data === null || data === undefined) throw new Error('上游返回空数据');
  if (typeof data !== 'object') throw new Error('上游返回格式无效');
  return data;
}

async function callTool(ctx, name, args) {
  const result = await ctx.mcp.call(name, args);
  return decodeResult(result);
}

function hostOf(raw) {
  const value = String(raw ?? '').trim().toLowerCase();
  if (!value) return '';
  const withScheme = value.includes('://') ? value : `https://${value}`;
  try {
    return new URL(withScheme).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

function normalizeHost(raw) {
  const host = hostOf(raw);
  if (!host || !/^[a-z0-9][a-z0-9.-]*\.[a-z0-9-]{2,}$/.test(host)) {
    throw fail('news 地址需要有效域名', 'OBJECT_INVALID_REF');
  }
  return host;
}

function formatCents(cents) {
  if (!Number.isFinite(cents)) return '';
  return `${(cents / 100).toFixed(2)} lei`;
}

function minPrice(value) {
  if (!value || typeof value !== 'object') return null;
  const values = Object.values(value).filter(Number.isFinite);
  if (!values.length) return null;
  return Math.min(...values);
}

function entryText(entry, host) {
  const parts = [cleanText(entry.name || host, 120), `(${host})`];
  if (entry.da != null) parts.push(`DA ${entry.da}`);
  if (entry.dr != null) parts.push(`DR ${entry.dr}`);
  const price = minPrice(entry.priceCentsByCampaign);
  if (price !== null) parts.push(`最低 ${formatCents(price)}（不含增值税）`);
  return cleanText(parts.join(' '), 500);
}

function toSearchResult(entry) {
  const host = hostOf(entry?.url);
  if (!host) return null;
  return {
    ref: `${ADAPTER_ID}@news=${host}`,
    text: entryText(entry, host)
  };
}

function clampLimit(value) {
  const n = Number.isFinite(Number(value)) ? Math.trunc(Number(value)) : DEFAULT_LIMIT;
  if (n < 1) return 1;
  if (n > MAX_PUBLIC_LIMIT) return MAX_PUBLIC_LIMIT;
  return n;
}

async function search(query, options, ctx) {
  const started = Date.now();
  try {
    if (options?.signal?.aborted) throw new Error('请求已取消');
    const keyword = cleanText(query, 120);
    if (!keyword) return { ok: true, latencyMs: Date.now() - started, results: [] };
    const limit = clampLimit(options?.recallLimit);
    const data = await callTool(ctx, 'search_catalog', { search: keyword, limit });
    const entries = Array.isArray(data.entries) ? data.entries : [];
    const results = entries.map(toSearchResult).filter(Boolean);
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: cleanText(error?.message || error, 300) }
    };
  }
}

export const engine = {
  id: 'gateway.search:comunicate-eu',
  group: 'gateway.search',
  name: 'comunicate-eu',
  displayName: 'Comunicate.eu 目录搜索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['turism', 'sanatate', 'press release']
  }],
  runtime: {
    kind: 'search',
    search
  }
};

async function findSiteId(host, ctx) {
  const data = await callTool(ctx, 'search_catalog', { search: host, limit: MAX_PUBLIC_LIMIT });
  const entries = Array.isArray(data.entries) ? data.entries : [];
  const match = entries.find((entry) => hostOf(entry?.url) === host);
  if (!match?.id) throw fail(`目录中未找到域名 ${host}`, 'OBJECT_NOT_FOUND');
  return String(match.id);
}

async function resolveNews(raw, ctx) {
  const host = normalizeHost(raw);
  const siteId = await findSiteId(host, ctx);
  const data = await callTool(ctx, 'get_site', { siteId });
  if (!data.id) throw fail('上游返回的站点数据缺少 id', 'OBJECT_NOT_FOUND');
  return { type: 'news', data };
}

function parseBudget(raw) {
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) {
    throw fail('price 地址需要正数预算（lei，最多两位小数）', 'OBJECT_INVALID_REF');
  }
  const value = Number(raw);
  if (!(value > 0 && value <= 1000000)) throw fail('预算超出范围', 'OBJECT_INVALID_REF');
  return value;
}

async function resolvePrice(raw, ctx) {
  const bugetLei = parseBudget(raw);
  const data = await callTool(ctx, 'plan_budget', { bugetLei });
  return { type: 'price', data };
}

async function resolveRelease(raw, ctx) {
  const wanted = raw.toUpperCase();
  if (!/^[A-Z_]{2,40}$/.test(wanted)) {
    throw fail('release 地址需要活动类型标识', 'OBJECT_INVALID_REF');
  }
  const data = await callTool(ctx, 'list_campaign_types', {});
  const items = Array.isArray(data.items) ? data.items : [];
  const item = items.find((entry) => String(entry?.id).toUpperCase() === wanted);
  if (!item) throw fail(`未找到活动类型 ${wanted}`, 'OBJECT_NOT_FOUND');
  return { type: 'release', data: item };
}

export async function resolve(address, _options, ctx) {
  const { type, value } = parseAddress(address);
  if (type === 'news') return resolveNews(value, ctx);
  if (type === 'price') return resolvePrice(value, ctx);
  if (type === 'release') return resolveRelease(value, ctx);
  throw fail('未知对象类型', 'OBJECT_INVALID_REF');
}
