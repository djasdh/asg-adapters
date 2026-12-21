const ADAPTER = 'apify-external-business-intelligence-11961876';

// ctx.mcp.call 使用 gateway.yaml 中 search.sources 的绑定键，而不是上游原生工具名。
const NEWS_SOURCE = 'apify_ext_news';
const STORE_SOURCE = 'apify_ext_shopify_apps';

const MAX_INDEX = 50;
const NEWS_KEYS = new Set(['q', 'i', 'loc', 'tf']);
const STORE_KEYS = new Set(['q', 'i', 'h']);
const AUTH_PATTERN = /APIFY_TOKEN|apify token|unauthori[sz]ed|authentication|AUTH_REQUIRED|401|403|forbidden|missing[^.]*token|token[^.]*required/i;

function codedError(code, message, cause) {
  const error = new Error(message);
  error.code = code;
  if (cause !== undefined) error.cause = cause;
  return error;
}

function invalidRef() {
  return codedError('OBJECT_INVALID_REF', '未知或格式错误的对象地址');
}

function notFound() {
  return codedError('OBJECT_NOT_FOUND', '未找到指定对象');
}

function upstreamError(message, cause) {
  return codedError('OBJECT_UPSTREAM_ERROR', message, cause);
}

function responseText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  for (const part of content) {
    if (part && typeof part.text === 'string') return part.text;
  }
  return '';
}

function parsePayload(result) {
  if (result?.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = responseText(result);
  if (!text) throw upstreamError('上游响应为空');
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object') return parsed;
  } catch (error) {
    throw upstreamError('上游响应不是有效 JSON', error);
  }
  throw upstreamError('上游响应不是对象');
}

function toReadError(error) {
  const message = String(error?.message ?? error);
  if (AUTH_PATTERN.test(message)) {
    return codedError('OBJECT_AUTH_REQUIRED', '上游读取需要有效的 APIFY_TOKEN', error);
  }
  return upstreamError(`上游读取失败：${message}`, error);
}

async function callSource(source, args, ctx, signal) {
  let result;
  try {
    result = await ctx.mcp.call(source, args, { signal });
  } catch (error) {
    throw toReadError(error);
  }
  if (result?.isError) {
    throw toReadError(new Error(responseText(result) || '上游返回错误'));
  }
  return parsePayload(result);
}

function parseAddress(address, prefix, allowedKeys) {
  if (typeof address !== 'string' || !address.startsWith(prefix)) throw invalidRef();
  const params = new URLSearchParams(address.slice(prefix.length));
  for (const key of params.keys()) {
    if (!allowedKeys.has(key)) throw invalidRef();
  }
  return params;
}

function requireQuery(params) {
  const query = (params.get('q') || '').trim();
  if (!query) throw invalidRef();
  return query;
}

function requireIndex(params) {
  const raw = params.get('i');
  if (raw === null || !/^\d+$/.test(raw)) throw invalidRef();
  const index = Number(raw);
  if (!Number.isSafeInteger(index) || index < 0 || index >= MAX_INDEX) throw invalidRef();
  return index;
}

function requireItems(payload) {
  if (!Array.isArray(payload?.items)) throw upstreamError('上游未返回 items 数组');
  return payload.items;
}

function pickItem(payload, index) {
  const items = requireItems(payload);
  const item = items[index];
  if (!item || typeof item !== 'object') throw notFound();
  return item;
}

function pickOnlyItem(payload) {
  const items = requireItems(payload);
  if (items.length === 0) throw notFound();
  if (items.length !== 1) {
    throw codedError('OBJECT_AMBIGUOUS', '上游返回多个应用，无法由句柄唯一确定对象');
  }
  return items[0];
}

function assertNews(item) {
  if (typeof item.title !== 'string' || !item.title.trim()) {
    throw upstreamError('上游新闻记录缺少 title');
  }
}

function assertStore(item) {
  if (typeof item.appName !== 'string' || !item.appName.trim()) {
    throw upstreamError('上游应用记录缺少 appName');
  }
}

function newsArgs(query, maxArticles, locale, timeframe) {
  const args = {
    mode: 'news_headlines_intel',
    queries: [query],
    maxArticles,
    decodeUrls: true,
    dedupeSimilarStories: true,
    watchDiff: false
  };
  if (locale) args.locales = [locale];
  if (timeframe) args.timeframe = timeframe;
  return args;
}

function storeSearchArgs(query, maxApps) {
  return {
    mode: 'app_intelligence',
    searchQueries: [query],
    maxApps,
    watchDiff: false,
    crmPreset: 'default'
  };
}

function storeHandleArgs(handle) {
  return {
    mode: 'app_intelligence',
    appHandlesOrUrls: [handle],
    maxApps: 1,
    watchDiff: false,
    crmPreset: 'default'
  };
}

async function resolveNews(address, options, ctx) {
  const params = parseAddress(address, 'news.', NEWS_KEYS);
  const query = requireQuery(params);
  const index = requireIndex(params);
  const args = newsArgs(
    query,
    index + 1,
    params.get('loc') || undefined,
    params.get('tf') || undefined
  );
  const payload = await callSource(NEWS_SOURCE, args, ctx, options?.signal);
  const item = pickItem(payload, index);
  assertNews(item);
  return { type: 'news', data: { ...item, query, resultIndex: index } };
}

async function readStoreByQuery(query, index, options, ctx) {
  const payload = await callSource(
    STORE_SOURCE,
    storeSearchArgs(query, index + 1),
    ctx,
    options?.signal
  );
  const item = pickItem(payload, index);
  assertStore(item);
  return { type: 'store', data: { ...item, query, resultIndex: index } };
}

async function readStoreByHandle(handle, options, ctx) {
  if (!handle) throw invalidRef();
  const payload = await callSource(
    STORE_SOURCE,
    storeHandleArgs(handle),
    ctx,
    options?.signal
  );
  const item = pickOnlyItem(payload);
  assertStore(item);
  return { type: 'store', data: { ...item, sourceHandle: handle } };
}

async function resolveStore(address, options, ctx) {
  const params = parseAddress(address, 'store.', STORE_KEYS);
  const handle = (params.get('h') || '').trim();
  if (handle) {
    if (params.has('q') || params.has('i')) throw invalidRef();
    return readStoreByHandle(handle, options, ctx);
  }
  const query = requireQuery(params);
  const index = requireIndex(params);
  return readStoreByQuery(query, index, options, ctx);
}

export async function resolve(address, options, ctx) {
  if (typeof address !== 'string') throw invalidRef();
  if (address.startsWith('news.')) return resolveNews(address, options, ctx);
  if (address.startsWith('store.')) return resolveStore(address, options, ctx);
  throw invalidRef();
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function formatNews(item) {
  if (!item || typeof item !== 'object') return '';
  const title = oneLine(item.title);
  if (!title) return '';
  const publisher = oneLine(item.publisherName);
  const publishedAt = oneLine(item.publishedAt);
  const url = oneLine(item.publisherUrl || item.url);
  return [title, publisher, publishedAt, url].filter(Boolean).join(' | ');
}

function clampRecall(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 10;
  return Math.min(50, Math.max(1, Math.trunc(number)));
}

function newsRef(query, index) {
  return `${ADAPTER}@news.q=${encodeURIComponent(query)}&i=${index}`;
}

function buildNewsResults(items, query, limit) {
  const results = [];
  for (let index = 0; index < items.length; index += 1) {
    if (results.length >= limit) break;
    const text = formatNews(items[index]);
    if (!text) continue;
    results.push({ ref: newsRef(query, index), text });
  }
  return results;
}

export const engine = {
  id: 'gateway.search:apify-external-news',
  group: 'gateway.search',
  name: 'apify-external-news',
  displayName: 'Apify 外部新闻情报',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['OpenAI 最新动态', 'NVIDIA AI 危机']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const normalized = typeof query === 'string' ? query.trim() : '';
      if (!normalized) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: '查询不能为空' }
        };
      }
      try {
        const limit = clampRecall(options?.recallLimit);
        const payload = await callSource(
          NEWS_SOURCE,
          newsArgs(normalized, limit),
          ctx,
          options?.signal
        );
        const items = requireItems(payload);
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: buildNewsResults(items, normalized, limit)
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: String(error?.message ?? error) }
        };
      }
    }
  }
};
