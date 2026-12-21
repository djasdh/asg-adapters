const ADAPTER_ID = 'deutsche-welle-dw-news-in-31-languag-8906c0c4';
const ENGINE_ID = `gateway.search:${ADAPTER_ID}`;
const DEFAULT_LANGUAGE = 'en';
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function upstreamError(message) {
  return Object.assign(new Error(message), { code: 'UPSTREAM_ERROR' });
}

function isObject(value) {
  return value !== null && typeof value === 'object';
}

function articleRef(url) {
  return `${ADAPTER_ID}@article=${encodeURIComponent(url)}`;
}

function isDwHost(hostname) {
  return hostname === 'dw.com' || hostname.endsWith('.dw.com');
}

function toDwUrl(raw) {
  if (typeof raw !== 'string') return null;
  let value = raw.trim();
  if (value.startsWith('/')) value = `https://www.dw.com${value}`;
  try {
    const url = new URL(value);
    if (!/^https?:$/.test(url.protocol) || !isDwHost(url.hostname)) return null;
    url.protocol = 'https:';
    return url.href;
  } catch {
    return null;
  }
}

function firstText(content) {
  if (!Array.isArray(content)) return null;
  for (const part of content) {
    if (part && part.type === 'text' && typeof part.text === 'string') return part.text;
  }
  return null;
}

function unwrap(result) {
  if (!result || result.isError) throw upstreamError('上游读取失败');
  if (result.structuredContent != null) return result.structuredContent;
  const text = firstText(result.content);
  if (text == null) throw upstreamError('上游未返回可解析内容');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function extractItems(data) {
  if (Array.isArray(data)) return data;
  if (!isObject(data)) return null;
  for (const key of ['items', 'articles', 'headlines', 'results', 'data']) {
    if (Array.isArray(data[key])) return data[key];
  }
  return null;
}

function pickUrl(item) {
  if (!isObject(item)) return null;
  const value = item.url ?? item.link ?? item.href ?? item.article_url;
  return typeof value === 'string' ? value : null;
}

function pickTitle(item) {
  if (!isObject(item)) return null;
  const value = item.title ?? item.headline ?? item.name;
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function pickText(item, key) {
  if (!isObject(item)) return null;
  const value = item[key];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function oneLine(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

function resultText(item, title) {
  for (const key of ['summary', 'description', 'snippet', 'date', 'published']) {
    const extra = pickText(item, key);
    if (extra) return oneLine(`${title} — ${extra}`);
  }
  return oneLine(title);
}

function hasArticleData(data) {
  for (const key of ['title', 'headline', 'content', 'text', 'body', 'url']) {
    if (typeof data[key] === 'string' && data[key].trim()) return true;
  }
  return false;
}

function normalizeArticle(data, url) {
  if (typeof data === 'string' && data.trim()) return { url, text: data.trim() };
  if (!isObject(data) || Array.isArray(data) || !hasArticleData(data)) return null;
  return data;
}

async function resolveArticle(encodedUrl, ctx) {
  let decoded;
  try {
    decoded = decodeURIComponent(encodedUrl);
  } catch {
    throw invalidRef('文章链接编码无效');
  }
  const url = toDwUrl(decoded);
  if (!url) throw invalidRef('仅支持 dw.com 链接');
  const result = await ctx.mcp.call('dw_get_article', { url });
  const data = normalizeArticle(unwrap(result), url);
  if (!data) throw Object.assign(new Error('未返回文章内容'), { code: 'OBJECT_NOT_FOUND' });
  return { type: 'article', data };
}

function mapNewsItems(items) {
  const records = [];
  const seen = new Set();
  for (const item of items) {
    const url = toDwUrl(pickUrl(item));
    const title = pickTitle(item);
    if (!url || !title || seen.has(url)) continue;
    seen.add(url);
    records.push({ ref: articleRef(url), text: oneLine(title) });
  }
  return records;
}

async function resolveNews(language, ctx) {
  const result = await ctx.mcp.call('dw_headlines', { language, limit: MAX_LIMIT });
  const items = extractItems(unwrap(result));
  if (!items) throw upstreamError('上游返回格式无法识别');
  const records = mapNewsItems(items);
  if (items.length > 0 && records.length === 0) {
    throw upstreamError('新闻列表缺少可用链接');
  }
  return { type: 'news', data: { language, items: records } };
}

export async function resolve(address, _options, ctx) {
  const article = /^article=(.+)$/.exec(address);
  if (article) return resolveArticle(article[1], ctx);
  const news = /^news=([a-z]{2}(?:-[a-z]{2})?)$/.exec(address);
  if (news) return resolveNews(news[1], ctx);
  throw invalidRef('未知地址');
}

function cleanQuery(query) {
  return typeof query === 'string' ? query.trim() : '';
}

function clampLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return DEFAULT_LIMIT;
  return Math.max(1, Math.min(MAX_LIMIT, Math.floor(number)));
}

function buildResults(items, limit) {
  const results = [];
  const seen = new Set();
  for (const item of items) {
    const url = toDwUrl(pickUrl(item));
    const title = pickTitle(item);
    if (!url || !title || seen.has(url)) continue;
    seen.add(url);
    results.push({ ref: articleRef(url), text: resultText(item, title) });
    if (results.length >= limit) break;
  }
  return results;
}

export const engine = {
  id: ENGINE_ID,
  group: 'gateway.search',
  name: 'deutsche-welle-dw-news',
  displayName: '德国之声 DW 新闻搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Germany economy', 'Ukraine', 'climate policy']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      try {
        const q = cleanQuery(query);
        if (!q) throw new Error('查询词不能为空');
        const limit = clampLimit(options?.recallLimit);
        const result = await ctx.mcp.call('dw_search_news', {
          query: q,
          language: DEFAULT_LANGUAGE,
          limit
        });
        const items = extractItems(unwrap(result));
        if (!items) throw new Error('上游返回格式无法识别');
        const results = buildResults(items, limit);
        if (items.length > 0 && results.length === 0) {
          throw new Error('搜索结果缺少可用的文章链接');
        }
        return { ok: true, latencyMs: Date.now() - startedAt, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: { kind: 'api', message: String(error?.message || error) }
        };
      }
    }
  }
};
