const ADAPTER_ID = 'appstorepulse-x402-178955e9';
const TOOL_PRODUCT = 'audit_appstore_product';
const TOOL_SEARCH = 'search_appstore_competitors';
const TOOL_REVIEWS = 'mine_appstore_reviews';

function coded(code, message) {
  return Object.assign(new Error(message), { code });
}

function asText(value, fallback = '', max = 120) {
  const raw = value == null ? '' : String(value);
  return (raw || fallback).replace(/\s+/g, ' ').trim().slice(0, max);
}

function toNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function fullRef(address) {
  return `${ADAPTER_ID}@${address}`;
}

function productRef(country, trackId) {
  return fullRef(`product=${country}:${trackId}`);
}

function reviewRef(country, trackId) {
  return fullRef(`review=${country}:${trackId}`);
}

function isValidTerm(term) {
  return typeof term === 'string' && term.length >= 2 && term.length <= 120;
}

function isValidLimit(value) {
  return Number.isInteger(value) && value >= 1 && value <= 25;
}

function normalizeLimit(raw) {
  if (raw === undefined || raw === null || raw === '') return 10;
  const n = Number(raw);
  if (!Number.isFinite(n)) return 10;
  return Math.min(25, Math.max(1, Math.round(n)));
}

function extractErrorText(r) {
  const text = Array.isArray(r?.content)
    ? r.content.map((c) => (typeof c?.text === 'string' ? c.text : '')).join(' ').trim()
    : '';
  if (!text) return '上游工具调用失败';
  try {
    const body = JSON.parse(text);
    if (body && typeof body.error === 'string') return body.error;
  } catch {
    return text;
  }
  return text;
}

function classifyError(message) {
  if (/payment required|x402|unauthorized|authentication|api key/i.test(message)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/no app store listing|not found|no .* found/i.test(message)) {
    return 'OBJECT_NOT_FOUND';
  }
  return 'OBJECT_UPSTREAM_ERROR';
}

function extractPayload(r) {
  if (r?.structuredContent && typeof r.structuredContent === 'object') {
    return r.structuredContent;
  }
  const text = Array.isArray(r?.content)
    ? r.content.map((c) => (typeof c?.text === 'string' ? c.text : '')).join('')
    : '';
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function callTool(ctx, name, args, signal) {
  let r;
  try {
    r = await ctx.mcp.call(name, args, { signal });
  } catch (err) {
    throw coded('OBJECT_UPSTREAM_ERROR', err?.message || '上游 MCP 调用失败');
  }
  if (r?.isError) {
    const message = extractErrorText(r);
    throw coded(classifyError(message), message);
  }
  const data = extractPayload(r);
  if (!data || typeof data !== 'object') {
    throw coded('OBJECT_UPSTREAM_ERROR', '上游响应缺少可解析的对象数据');
  }
  return data;
}

function parseAppBody(body, type) {
  const m = /^([a-zA-Z]{2}):(\d{5,15})$/.exec(body);
  if (!m) {
    throw coded('OBJECT_INVALID_REF', `${type} 地址应为 ${type}=<两位国家代码>:<5-15位数字应用ID>`);
  }
  return { country: m[1].toLowerCase(), trackId: m[2] };
}

function parseSearchBody(body) {
  const m = /^([a-zA-Z]{2}):(\d{1,2}):(.+)$/.exec(body);
  if (!m) {
    throw coded(
      'OBJECT_INVALID_REF',
      'search-result 地址应为 search-result=<国家代码>:<1-25>:<URL编码关键词>'
    );
  }
  let term;
  try {
    term = decodeURIComponent(m[3]).trim();
  } catch {
    throw coded('OBJECT_INVALID_REF', '搜索关键词的 URL 编码无效');
  }
  const limit = Number(m[2]);
  if (!isValidTerm(term) || !isValidLimit(limit)) {
    throw coded('OBJECT_INVALID_REF', '搜索关键词长度须为 2-120，limit 须为 1-25');
  }
  return { country: m[1].toLowerCase(), limit, term };
}

function withProductRef(c, country) {
  if (!c || typeof c !== 'object') return {};
  const id = String(c.trackId ?? '');
  if (!/^\d{5,15}$/.test(id)) return { ...c };
  return { ...c, ref: productRef(country, id) };
}

function formatCandidate(c) {
  const rank = asText(c?.rank, '?', 4);
  const name = asText(c?.trackName, '未命名应用', 80);
  const seller = asText(c?.sellerName, '未知开发者', 60);
  const price = asText(c?.formattedPrice, '未知价格', 24);
  const rating = toNumber(c?.averageUserRating).toFixed(2);
  const count = toNumber(c?.userRatingCount);
  const genre = asText(c?.primaryGenre, '未分类', 40);
  return `#${rank} ${name} | ${seller} | ${price} | ${rating}★(${count}) | ${genre}`;
}

function toSearchResults(competitors, country) {
  const out = [];
  for (const c of competitors) {
    const row = withProductRef(c, country);
    if (row.ref) out.push({ ref: row.ref, text: formatCandidate(c) });
  }
  return out;
}

async function readProduct(body, options, ctx) {
  const p = parseAppBody(body, 'product');
  const data = await callTool(ctx, TOOL_PRODUCT, { id: p.trackId, country: p.country }, options.signal);
  if (String(data.trackId ?? '') !== p.trackId) {
    throw coded('OBJECT_UPSTREAM_ERROR', '上游返回的 trackId 与请求不一致');
  }
  return {
    type: 'product',
    data,
    links: {
      reviews: {
        ref: reviewRef(p.country, p.trackId),
        text: asText(data.trackName, p.trackId, 80) + ' 的近期评论分析'
      }
    }
  };
}

async function readReview(body, options, ctx) {
  const p = parseAppBody(body, 'review');
  const data = await callTool(ctx, TOOL_REVIEWS, { id: p.trackId, country: p.country }, options.signal);
  if (String(data.trackId ?? '') !== p.trackId) {
    throw coded('OBJECT_UPSTREAM_ERROR', '上游返回的 trackId 与请求不一致');
  }
  return {
    type: 'review',
    data,
    links: {
      product: {
        ref: productRef(p.country, p.trackId),
        text: asText(data.trackId, p.trackId, 80) + ' 的应用档案'
      }
    }
  };
}

async function readSearchResult(body, options, ctx) {
  const q = parseSearchBody(body);
  const raw = await callTool(
    ctx,
    TOOL_SEARCH,
    { term: q.term, country: q.country, limit: q.limit },
    options.signal
  );
  const competitors = Array.isArray(raw.competitors)
    ? raw.competitors.map((c) => withProductRef(c, q.country))
    : [];
  return { type: 'search-result', data: { ...raw, competitors } };
}

export async function resolve(address, options = {}, ctx) {
  const raw = String(address ?? '');
  const i = raw.indexOf('=');
  if (i <= 0) throw coded('OBJECT_INVALID_REF', '未知对象地址');
  const type = raw.slice(0, i);
  const body = raw.slice(i + 1);
  if (type === 'product') return readProduct(body, options, ctx);
  if (type === 'review') return readReview(body, options, ctx);
  if (type === 'search-result') return readSearchResult(body, options, ctx);
  throw coded('OBJECT_INVALID_REF', '未知对象地址');
}

function parseQuery(query) {
  const s = String(query ?? '').trim();
  const m = /^([a-zA-Z]{2}):\s*(.+)$/.exec(s);
  if (!m) return { country: 'us', term: s };
  return { country: m[1].toLowerCase(), term: m[2].trim() };
}

async function searchUpstream(query, options, ctx) {
  const started = Date.now();
  try {
    const parsed = parseQuery(query);
    if (!isValidTerm(parsed.term)) {
      throw coded('OBJECT_INVALID_REF', '搜索关键词长度须为 2-120');
    }
    const limit = normalizeLimit(options?.recallLimit);
    const data = await callTool(
      ctx,
      TOOL_SEARCH,
      { term: parsed.term, country: parsed.country, limit },
      options?.signal
    );
    const competitors = Array.isArray(data.competitors) ? data.competitors : [];
    return {
      ok: true,
      latencyMs: Date.now() - started,
      results: toSearchResults(competitors, parsed.country)
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: err?.message || '搜索失败' }
    };
  }
}

export const engine = {
  id: 'gateway.search:appstorepulse-x402',
  group: 'gateway.search',
  name: 'appstorepulse-x402',
  displayName: 'App Store 应用搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['ai note taker', 'gb: habit tracker']
    }
  ],
  runtime: {
    kind: 'search',
    search: searchUpstream
  }
};
