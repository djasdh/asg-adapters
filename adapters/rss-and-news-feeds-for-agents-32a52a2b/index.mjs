const ADAPTER_ID = 'rss-and-news-feeds-for-agents-32a52a2b';

const TASK = {
  feed: '读取该站点或订阅源的最新条目。',
  discover: '查找该站点公开的 RSS、Atom 或 JSON Feed 地址。',
  news: '查询该主题的最新新闻。',
};

const ITEM_KEYS = ['items', 'results', 'stories', 'entries', 'articles'];
const FEED_KEYS = ['feeds', 'items', 'results', 'found'];

function invalidRef() {
  return Object.assign(new Error('无效的订阅源或新闻地址'), { code: 'OBJECT_INVALID_REF' });
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function textContent(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function upstreamError(result) {
  const message = oneLine(textContent(result)).slice(0, 500) || '上游工具返回错误';
  const auth = /unauthori[sz]ed|forbidden|authentication required|\b401\b|\b403\b/i.test(message);
  return Object.assign(new Error(`上游读取失败：${message}`), {
    code: auth ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR',
  });
}

function readPayload(result) {
  if (!result || result.isError) throw upstreamError(result);
  let payload = result.structuredContent;
  if (payload == null) {
    const text = textContent(result);
    if (!text) throw new Error('上游返回为空');
    try {
      payload = JSON.parse(text);
    } catch {
      payload = { text };
    }
  }
  if (typeof payload === 'string') {
    try {
      payload = JSON.parse(payload);
    } catch {
      payload = { text: payload };
    }
  }
  return payload;
}

function findArray(value, keys, depth = 0) {
  if (Array.isArray(value)) return value;
  if (!isRecord(value) || depth > 3) return null;
  for (const key of keys) {
    if (Array.isArray(value[key])) return value[key];
  }
  for (const key of ['data', 'result', 'feed', 'payload']) {
    if (isRecord(value[key])) {
      const found = findArray(value[key], keys, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

function asRecord(payload) {
  return isRecord(payload) ? payload : { raw: payload };
}

function decodePart(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw invalidRef();
  }
}

function isHttpUrl(value) {
  try {
    const url = new URL(String(value).trim());
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

function checkHttpUrl(value) {
  const text = String(value ?? '').trim();
  if (!text || text.length > 2000 || !isHttpUrl(text)) throw invalidRef();
  return text;
}

function parseNewsAddress(rest) {
  const match = /^([^&]+)(?:&url=([^&]+))?$/.exec(rest);
  if (!match) throw invalidRef();
  const query = decodePart(match[1]).trim();
  if (!query || query.length > 300) throw invalidRef();
  const url = match[2] ? checkHttpUrl(decodePart(match[2])) : null;
  return { query, url };
}

function feedRef(url) {
  return `${ADAPTER_ID}@feed=${encodeURIComponent(url)}`;
}

function discoveryRef(url) {
  return `${ADAPTER_ID}@rss-feed=${encodeURIComponent(url)}`;
}

function newsRef(query) {
  return `${ADAPTER_ID}@news=${encodeURIComponent(query)}`;
}

function storyRef(query, url) {
  return `${ADAPTER_ID}@news=${encodeURIComponent(query)}&url=${encodeURIComponent(url)}`;
}

function normalizeUrl(value) {
  try {
    const url = new URL(String(value).trim());
    url.hash = '';
    return url.toString().replace(/\/+$/, '');
  } catch {
    return String(value ?? '').trim().replace(/\/+$/, '');
  }
}

function urlFromVariant(value) {
  if (typeof value === 'string') return value;
  if (isRecord(value)) return firstString(value.url, value.link, value.href);
  return '';
}

function urlsOf(item) {
  const urls = [];
  if (!isRecord(item)) return urls;
  const primary = firstString(item.url, item.link);
  if (primary) urls.push(primary);
  const variants = item.also_on;
  if (Array.isArray(variants)) {
    for (const variant of variants) {
      const url = urlFromVariant(variant);
      if (url) urls.push(url);
    }
  } else if (isRecord(variants)) {
    for (const variant of Object.values(variants)) {
      const url = urlFromVariant(variant);
      if (url) urls.push(url);
    }
  }
  return urls;
}

async function callFeedItems(ctx, url, signal) {
  const result = await ctx.mcp.call('rss_feed_items', {
    url,
    limit: 20,
    max_chars: 30000,
    task_context: TASK.feed,
  }, { signal });
  return readPayload(result);
}

async function callFeedFind(ctx, url, signal) {
  const result = await ctx.mcp.call('rss_feed_find', {
    url,
    task_context: TASK.discover,
  }, { signal });
  return readPayload(result);
}

async function callNews(ctx, query, limit, signal) {
  const base = { query, task_context: TASK.news };
  let result = await ctx.mcp.call('rss_news_search', { ...base, limit }, { signal });
  if (result?.isError && /limit/i.test(textContent(result))) {
    result = await ctx.mcp.call('rss_news_search', base, { signal });
  }
  return readPayload(result);
}

async function resolveFeed(url, signal, ctx) {
  const payload = await callFeedItems(ctx, url, signal);
  const items = findArray(payload, ITEM_KEYS);
  if (!items) throw new Error('上游未返回条目列表');
  return {
    type: 'feed',
    data: { ...asRecord(payload), items },
    links: {
      discovery: {
        ref: discoveryRef(url),
        text: '查找该站点的订阅源',
      },
    },
  };
}

async function resolveDiscovery(url, signal, ctx) {
  const payload = await callFeedFind(ctx, url, signal);
  const feeds = findArray(payload, FEED_KEYS);
  if (!feeds) throw new Error('上游未返回订阅源列表');
  return {
    type: 'rss-feed',
    data: { ...asRecord(payload), feeds },
    links: {
      latest: {
        ref: feedRef(url),
        text: '读取该站点或订阅源的最新条目',
      },
    },
  };
}

function selectStory(items, targetUrl) {
  const target = normalizeUrl(targetUrl);
  return items.find((item) => isRecord(item) && urlsOf(item).some((url) => normalizeUrl(url) === target));
}

async function resolveNews(rest, signal, ctx) {
  const { query, url } = parseNewsAddress(rest);
  const payload = await callNews(ctx, query, url ? 50 : 20, signal);
  const items = findArray(payload, ITEM_KEYS);
  if (!items) throw new Error('上游未返回新闻列表');
  if (!url) {
    return {
      type: 'news',
      data: { ...asRecord(payload), query, items },
    };
  }
  const story = selectStory(items, url);
  if (!story) {
    throw Object.assign(new Error('未在当前新闻结果中找到该报道'), { code: 'OBJECT_NOT_FOUND' });
  }
  return {
    type: 'news',
    data: { ...story, query, url: firstString(story.url, story.link) || url },
    links: {
      topic: {
        ref: newsRef(query),
        text: '查看该主题的全部新闻',
      },
    },
  };
}

export async function resolve(address, { signal } = {}, ctx) {
  const match = /^([a-z][a-z0-9-]*)=(.*)$/.exec(String(address ?? ''));
  if (!match) throw invalidRef();
  const [, type, rest] = match;
  if (type === 'feed') return resolveFeed(checkHttpUrl(decodePart(rest)), signal, ctx);
  if (type === 'rss-feed') return resolveDiscovery(checkHttpUrl(decodePart(rest)), signal, ctx);
  if (type === 'news') return resolveNews(rest, signal, ctx);
  throw invalidRef();
}

function clampLimit(value, fallback, max) {
  if (value == null) return fallback;
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(1, Math.min(max, Math.floor(number)));
}

function searchText(item) {
  const title = firstString(item.title, item.name, item.url, item.link);
  const publisher = firstString(item.publisher, item.source);
  const published = firstString(item.published, item.published_at, item.date);
  const summary = firstString(item.summary, item.snippet, item.description, item.lead);
  return oneLine([title, publisher, published, summary].filter(Boolean).join(' · ')).slice(0, 800);
}

function toSearchResult(item, query) {
  if (!isRecord(item)) return null;
  const url = firstString(item.url, item.link);
  if (!isHttpUrl(url)) return null;
  return {
    ref: storyRef(query, url),
    text: searchText(item) || url,
  };
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: 'rss-news',
  displayName: 'RSS 新闻搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['人工智能 最新进展', 'OpenAI news', '气候变化'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const keyword = oneLine(query);
        if (!keyword) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'invalid', message: '查询不能为空' },
          };
        }
        const limit = clampLimit(options?.recallLimit, 10, 20);
        const payload = await callNews(ctx, keyword, limit, options?.signal);
        const items = findArray(payload, ITEM_KEYS);
        if (!items) throw new Error('上游未返回新闻列表');
        const results = items
          .map((item) => toSearchResult(item, keyword))
          .filter(Boolean)
          .slice(0, limit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: error?.code === 'OBJECT_AUTH_REQUIRED' ? 'auth' : 'api',
            message: oneLine(error?.message) || '新闻搜索失败',
          },
        };
      }
    },
  },
};
