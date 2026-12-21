const ADAPTER_ID = 'suprsonic-5db8a478';

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function unwrap(value) {
  if (isRecord(value) && typeof value.success === 'boolean' && 'data' in value) return value.data;
  return value;
}

function contentText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const block = content.find((item) => item && item.type === 'text' && typeof item.text === 'string');
  return block ? block.text : '';
}

function parseResult(result) {
  if (isRecord(result) && result.structuredContent != null) return unwrap(result.structuredContent);
  const text = contentText(result).replace(/\n\n\[Provider:[\s\S]*\]\s*$/, '').trim();
  if (!text) throw fail('OBJECT_UNAVAILABLE', '上游未返回内容');
  try {
    return unwrap(JSON.parse(text));
  } catch {
    throw fail('OBJECT_UNAVAILABLE', '上游返回了无法解析的内容');
  }
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function isAuthMessage(message) {
  return /HTTP\s*40[123]|unauthor|invalid.{0,20}key|api.?key|credit|payment required|insufficient/i.test(message);
}

function mapUpstreamError(error) {
  const message = errorMessage(error);
  if (isAuthMessage(message)) return fail('OBJECT_AUTH_REQUIRED', message);
  if (/not found|no result|no match/i.test(message)) return fail('OBJECT_NOT_FOUND', message);
  return fail('OBJECT_UNAVAILABLE', message);
}

async function callData(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    throw mapUpstreamError(error);
  }
  if (result?.isError) throw mapUpstreamError(new Error(contentText(result)));
  return parseResult(result);
}

async function getCompany(domain, ctx) {
  const clean = domain.toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(clean)) {
    throw fail('OBJECT_INVALID_REF', '公司域名格式无效');
  }
  const raw = await callData(ctx, 'suprsonic_companies', { domain: clean });
  if (raw == null || (Array.isArray(raw) && raw.length === 0)) throw fail('OBJECT_NOT_FOUND', '未找到该公司');
  const data = isRecord(raw) ? { ...raw, domain: clean } : { domain: clean, content: raw };
  return { type: 'company', data };
}

async function getEmail(address, ctx) {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
    throw fail('OBJECT_INVALID_REF', '邮箱地址格式无效');
  }
  const email = address.toLowerCase();
  const raw = await callData(ctx, 'suprsonic_email_verify', { email });
  if (raw == null) throw fail('OBJECT_NOT_FOUND', '未返回邮箱验证结果');
  const data = isRecord(raw) ? { ...raw, email } : { email, content: raw };
  return { type: 'email', data };
}

async function getPage(token, ctx) {
  let url = '';
  try {
    const parsed = new URL(Buffer.from(token, 'base64url').toString('utf8'));
    if (!/^https?:$/.test(parsed.protocol)) throw new Error('bad protocol');
    url = parsed.href;
  } catch {
    throw fail('OBJECT_INVALID_REF', '网页地址无效');
  }
  const raw = await callData(ctx, 'suprsonic_scrape', { url });
  if (raw == null) throw fail('OBJECT_NOT_FOUND', '未抓取到网页内容');
  const data = isRecord(raw) ? { ...raw, url } : { url, content: raw };
  return { type: 'page', data };
}

export async function resolve(address, _options, ctx) {
  let match = /^company=(.+)$/.exec(address);
  if (match) return getCompany(match[1], ctx);
  match = /^email=(.+)$/.exec(address);
  if (match) return getEmail(match[1], ctx);
  match = /^page=([A-Za-z0-9_-]+)$/.exec(address);
  if (match) return getPage(match[1], ctx);
  throw fail('OBJECT_INVALID_REF', '未知地址');
}

function pickString(obj, keys) {
  if (!isRecord(obj)) return '';
  for (const key of keys) {
    if (typeof obj[key] === 'string' && obj[key].trim()) return obj[key].trim();
  }
  return '';
}

function searchItems(data) {
  if (Array.isArray(data)) return data;
  if (!isRecord(data)) return [];
  for (const key of ['results', 'items', 'organic_results', 'organicResults', 'web_results']) {
    if (Array.isArray(data[key])) return data[key];
  }
  const web = data.web;
  if (isRecord(web) && Array.isArray(web.results)) return web.results;
  return [];
}

function itemUrl(item) {
  if (typeof item === 'string') return item;
  return pickString(item, ['url', 'link', 'href']);
}

function toHttpUrl(value) {
  if (typeof value !== 'string') return '';
  try {
    const parsed = new URL(value);
    return /^https?:$/.test(parsed.protocol) ? parsed.href : '';
  } catch {
    return '';
  }
}

function pageRef(value) {
  const url = toHttpUrl(value);
  if (!url) return null;
  return `${ADAPTER_ID}@page=${Buffer.from(url, 'utf8').toString('base64url')}`;
}

function oneLine(value, max = 600) {
  return String(value).replace(/\s+/g, ' ').trim().slice(0, max);
}

function normalizeResults(data, limit) {
  const out = [];
  for (const item of searchItems(data)) {
    const ref = pageRef(itemUrl(item));
    if (!ref) continue;
    const title = pickString(item, ['title', 'name']);
    const snippet = pickString(item, ['snippet', 'description', 'content', 'summary', 'text']);
    const text = oneLine([title, snippet].filter(Boolean).join(' — ') || '未命名网页');
    out.push({ ref, text });
    if (out.length >= limit) break;
  }
  return out;
}

function resultLimit(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 10;
  return Math.min(Math.floor(n), 20);
}

async function runSearch(query, options, ctx) {
  const started = Date.now();
  try {
    const q = String(query ?? '').trim();
    if (!q) return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message: '查询不能为空' } };
    const data = await callData(ctx, 'suprsonic_search', { query: q });
    const results = normalizeResults(data, resultLimit(options?.recallLimit));
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message: errorMessage(error) } };
  }
}

export const engine = {
  id: 'gateway.search:suprsonic-5db8a478',
  group: 'gateway.search',
  name: 'suprsonic',
  displayName: 'Suprsonic 网页搜索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['MCP OAuth 接入指南', 'site:stripe.com payments']
  }],
  runtime: {
    kind: 'search',
    search: runSearch
  }
};
