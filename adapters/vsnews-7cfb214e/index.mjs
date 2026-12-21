const ADAPTER_ID = 'vsnews-7cfb214e';
const SRC_LIST = 'vsnews_list_news';
const SRC_GET = 'vsnews_get_news';
const SRC_SEARCH = 'vsnews_search_news';

const CATEGORIES = new Set([
  'all', 'ai', 'crypto', 'us_equity', 'hk_equity', 'forex',
  'commodity', 'tech', 'politics', 'bond', 'sports'
]);
const LANGS = new Set(['cn', 'en']);
const COLLECTION_REF = /^collection=category=([a-z_]+)&lang=(cn|en)$/;

function codedError(code, message) {
  return Object.assign(new Error(message), { code });
}

function invalidRef() {
  return codedError('OBJECT_INVALID_REF', '未知地址');
}

function articleUrl(value) {
  if (typeof value !== 'string' || /\s/.test(value) || !value.startsWith('https://www.vsnews.ai/news/')) {
    return false;
  }
  try {
    const parsed = new URL(value);
    return /^\/news\/[a-z_]+\/\d+$/.test(parsed.pathname);
  } catch {
    return false;
  }
}

function parseCollection(address) {
  const match = COLLECTION_REF.exec(address);
  if (!match || !CATEGORIES.has(match[1]) || !LANGS.has(match[2])) throw invalidRef();
  return { kind: 'collection', category: match[1], lang: match[2] };
}

function parseNews(address) {
  const url = address.slice(5);
  if (!articleUrl(url)) throw invalidRef();
  return { kind: 'news', url };
}

function parseAddress(address) {
  if (typeof address !== 'string') throw invalidRef();
  if (address.startsWith('collection=')) return parseCollection(address);
  if (address.startsWith('news=')) return parseNews(address);
  throw invalidRef();
}

function payloadFrom(result) {
  if (result?.structuredContent != null) return result.structuredContent;
  const text = (result?.content ?? [])
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function errorDetail(result) {
  const detail = (result?.content ?? [])
    .map((part) => part?.text)
    .filter(Boolean)
    .join(' ');
  return detail || 'VsNews 上游工具返回错误';
}

async function callJson(ctx, source, args) {
  const result = await ctx.mcp.call(source, args);
  if (result?.isError) throw codedError('OBJECT_UPSTREAM_ERROR', errorDetail(result));
  const payload = payloadFrom(result ?? {});
  if (payload === undefined) {
    throw codedError('OBJECT_UPSTREAM_ERROR', 'VsNews 上游返回了无法解析的内容');
  }
  return payload;
}

function arrayOf(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  for (const key of ['items', 'news', 'results', 'data', 'list']) {
    const value = payload[key];
    if (Array.isArray(value)) return value;
  }
  for (const key of ['data', 'result']) {
    const value = payload[key];
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const nested = arrayOf(value);
      if (nested.length) return nested;
    }
  }
  return [];
}

function clean(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function recordOf(raw) {
  const url = raw?.url ?? raw?.link;
  if (!articleUrl(url)) return null;
  const parts = [
    clean(raw.title),
    clean(raw.source),
    clean(raw.summary ?? raw.description ?? raw.excerpt)
  ];
  return {
    ref: `${ADAPTER_ID}@news=${url}`,
    text: parts.filter(Boolean).join('｜') || url
  };
}

function collect(payload, limit) {
  const items = [];
  const seen = new Set();
  for (const raw of arrayOf(payload)) {
    const record = recordOf(raw);
    if (record === null || seen.has(record.ref)) continue;
    seen.add(record.ref);
    items.push(record);
    if (items.length >= limit) break;
  }
  return items;
}

function unwrapItem(payload) {
  if (Array.isArray(payload)) return payload[0] ?? null;
  if (!payload || typeof payload !== 'object') return null;
  for (const key of ['item', 'news', 'article', 'data', 'result']) {
    const value = payload[key];
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  }
  return payload;
}

async function resolveNews(url, ctx) {
  const payload = await callJson(ctx, SRC_GET, { url });
  const item = unwrapItem(payload);
  if (!item || typeof item.title !== 'string' || !item.title.trim()) {
    throw codedError('OBJECT_NOT_FOUND', '快讯不存在');
  }
  const data = articleUrl(item.url) ? item : { ...item, url };
  return { type: 'news', data };
}

async function resolveCollection(spec, ctx) {
  const payload = await callJson(ctx, SRC_LIST, {
    category: spec.category,
    lang: spec.lang
  });
  return { type: 'collection', data: { items: collect(payload, 50) } };
}

export async function resolve(address, _options, ctx) {
  const spec = parseAddress(address);
  if (spec.kind === 'news') return resolveNews(spec.url, ctx);
  return resolveCollection(spec, ctx);
}

function resultLimit(value) {
  const limit = Number(value);
  return Number.isInteger(limit) && limit > 0 ? Math.min(limit, 50) : 20;
}

async function runSearch(query, options, ctx) {
  const text = clean(query);
  if (!text) return [];
  const payload = await callJson(ctx, SRC_SEARCH, { query: text });
  return collect(payload, resultLimit(options?.recallLimit));
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

export const engine = {
  id: 'gateway.search:vsnews-7cfb214e',
  group: 'gateway.search',
  name: 'vsnews',
  displayName: 'VsNews 快讯搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['比特币 ETF', '美股 美元 最新消息', '人工智能 最新进展']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const results = await runSearch(query, options, ctx);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: messageOf(error) }
        };
      }
    }
  }
};
