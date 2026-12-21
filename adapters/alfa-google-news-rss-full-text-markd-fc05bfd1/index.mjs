const ADAPTER_ID = 'alfa-google-news-rss-full-text-markd-fc05bfd1';
const SOURCE_SEARCH = 'alfa_gn_search_google_news';
const SOURCE_TOP = 'alfa_gn_get_top_news';
const SOURCE_FEED = 'alfa_gn_fetch_rss_feeds';
const SOURCE_ARTICLE = 'alfa_gn_extract_article_markdown';

const URL_KEYS = ['realUrl', 'decodedUrl', 'originalUrl', 'resolvedUrl', 'articleUrl', 'link', 'url', 'sourceUrl'];
const TITLE_KEYS = ['title', 'headline', 'name'];
const SOURCE_KEYS = ['source', 'publisher', 'sourceName', 'domain', 'provider'];
const SUMMARY_KEYS = ['description', 'snippet', 'summary', 'excerpt'];
const PUBLISHED_KEYS = ['publishedAt', 'published', 'pubDate', 'date', 'publishedDate', 'timestamp'];
const LIST_KEYS = ['items', 'results', 'articles', 'news', 'stories', 'entries'];
const NESTED_KEYS = ['data', 'result', 'response', 'article'];
const MARKDOWN_KEYS = ['markdown', 'content', 'text', 'articleMarkdown', 'body', 'fullText'];

function fail(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function sanitizeLine(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim();
}

function isAuthMessage(text) {
  return /auth|unauthor|forbidden|401|403|api token|apify token|bearer/i.test(text);
}

function errorText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const parts = [];
  for (const part of content) {
    const line = sanitizeLine(part?.text);
    if (line) parts.push(line);
  }
  return parts.join(' ');
}

function upstreamError(result) {
  const message = errorText(result).slice(0, 300) || '上游返回错误';
  if (isAuthMessage(message)) {
    return fail('上游需要 Apify 授权：' + message, 'OBJECT_AUTH_REQUIRED');
  }
  return fail('上游读取失败：' + message, 'UPSTREAM_ERROR');
}

function mapThrown(error) {
  const message = sanitizeLine(error?.message).slice(0, 300) || '上游调用异常';
  if (isAuthMessage(message)) {
    return fail('上游需要 Apify 授权：' + message, 'OBJECT_AUTH_REQUIRED');
  }
  return fail('上游调用异常：' + message, 'UPSTREAM_ERROR');
}

function parseText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const chunks = [];
  for (const part of content) {
    if (typeof part?.text === 'string' && part.text.length) chunks.push(part.text);
  }
  if (!chunks.length) return null;
  const text = chunks.join('\n');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function payload(result) {
  if (result?.isError) throw upstreamError(result);
  const structured = result?.structuredContent;
  if (structured !== undefined && structured !== null) return structured;
  const parsed = parseText(result);
  if (parsed !== null) return parsed;
  throw fail('上游未返回内容', 'UPSTREAM_ERROR');
}

async function callTool(ctx, source, args, signal) {
  try {
    return await ctx.mcp.call(source, args, { signal });
  } catch (error) {
    throw mapThrown(error);
  }
}

function firstDefined(obj, keys) {
  if (!obj || typeof obj !== 'object') return undefined;
  for (const key of keys) {
    const value = obj[key];
    if (value !== undefined && value !== null) return value;
  }
  return undefined;
}

function toObject(value) {
  const item = Array.isArray(value) ? value[0] : value;
  if (!item || typeof item !== 'object' || Array.isArray(item)) return {};
  return item;
}

function validUrl(value) {
  if (typeof value !== 'string') return false;
  try {
    return /^https?:\/\//i.test(new URL(value).href);
  } catch {
    return false;
  }
}

function decodeValue(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw fail('地址编码无效', 'OBJECT_INVALID_REF');
  }
}

function articleRef(url) {
  return `${ADAPTER_ID}@article=${encodeURIComponent(url)}`;
}

function plainText(value) {
  if (typeof value === 'string') return sanitizeLine(value);
  const nested = firstDefined(value, ['name', 'title', 'domain', 'url']);
  return sanitizeLine(nested);
}

function itemUrl(item) {
  for (const key of URL_KEYS) {
    const value = item[key];
    if (typeof value !== 'string') continue;
    const candidate = value.trim();
    if (validUrl(candidate)) return candidate;
  }
  return '';
}

function normalizeNewsItem(item) {
  const obj = toObject(item);
  const url = itemUrl(obj);
  if (!url) return null;
  const news = {
    url,
    title: plainText(firstDefined(obj, TITLE_KEYS)) || url,
  };
  const source = plainText(firstDefined(obj, SOURCE_KEYS));
  if (source) news.source = source;
  const summary = plainText(firstDefined(obj, SUMMARY_KEYS)).slice(0, 280);
  if (summary) news.summary = summary;
  const published = firstDefined(obj, PUBLISHED_KEYS);
  if (published) news.publishedAt = sanitizeLine(String(published));
  return news;
}

function resultItems(value) {
  if (Array.isArray(value)) return value;
  const obj = toObject(value);
  const direct = firstDefined(obj, LIST_KEYS);
  if (Array.isArray(direct)) return direct;
  for (const key of ['data', 'result', 'response']) {
    const nested = obj[key];
    if (!nested) continue;
    const list = resultItems(nested);
    if (list.length) return list;
  }
  return [];
}

function normalizeNews(raw) {
  const output = [];
  for (const item of resultItems(raw)) {
    const news = normalizeNewsItem(item);
    if (news) output.push(news);
  }
  return output;
}

function newsText(item) {
  const parts = [item.title, item.source, item.summary].filter(Boolean);
  return sanitizeLine(parts.join(' — ')).slice(0, 600);
}

function collectionData(raw) {
  const items = normalizeNews(raw).map((news) => ({
    ref: articleRef(news.url),
    text: newsText(news),
  }));
  return { items };
}

function readMarkdown(value) {
  if (typeof value === 'string') return value.trim();
  const obj = toObject(value);
  const direct = firstDefined(obj, MARKDOWN_KEYS);
  if (typeof direct === 'string') {
    const markdown = direct.trim();
    if (markdown) return markdown;
  }
  const nested = firstDefined(obj, NESTED_KEYS);
  if (!nested) return '';
  return readMarkdown(nested);
}

function articleData(raw, url) {
  const markdown = readMarkdown(raw);
  if (!markdown) throw fail('文章正文为空或无法解析', 'OBJECT_NOT_FOUND');
  const obj = toObject(raw);
  const data = { url, markdown };
  const title = plainText(firstDefined(obj, TITLE_KEYS));
  if (title) data.title = title;
  return data;
}

function feedData(raw, url) {
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (!text) throw fail('RSS 内容为空', 'OBJECT_NOT_FOUND');
    return { url, raw: text };
  }
  const obj = toObject(raw);
  if (Object.keys(obj).length === 0) throw fail('RSS 内容为空', 'OBJECT_NOT_FOUND');
  return { ...obj, url };
}

async function resolveArticle(encoded, options, ctx) {
  const url = decodeValue(encoded);
  if (!validUrl(url)) throw fail('文章地址无效', 'OBJECT_INVALID_REF');
  const raw = payload(await callTool(ctx, SOURCE_ARTICLE, { url }, options.signal));
  return { type: 'article', data: articleData(raw, url) };
}

async function resolveFeed(encoded, options, ctx) {
  const url = decodeValue(encoded);
  if (!validUrl(url)) throw fail('RSS 地址无效', 'OBJECT_INVALID_REF');
  const raw = payload(await callTool(ctx, SOURCE_FEED, { feedUrls: [url] }, options.signal));
  return { type: 'rss-feed', data: feedData(raw, url) };
}

async function resolveQuery(encoded, options, ctx) {
  const query = sanitizeLine(decodeValue(encoded));
  if (!query) throw fail('新闻查询词无效', 'OBJECT_INVALID_REF');
  const raw = payload(await callTool(ctx, SOURCE_SEARCH, { query }, options.signal));
  return { type: 'news', data: collectionData(raw) };
}

async function resolveTop(options, ctx) {
  const raw = payload(await callTool(ctx, SOURCE_TOP, {}, options.signal));
  return { type: 'news', data: collectionData(raw) };
}

export async function resolve(address, options, ctx) {
  const article = /^article=(.+)$/.exec(address);
  if (article) return resolveArticle(article[1], options, ctx);
  const feed = /^rss-feed=(.+)$/.exec(address);
  if (feed) return resolveFeed(feed[1], options, ctx);
  if (address === 'news=top') return resolveTop(options, ctx);
  const query = /^news=query=(.+)$/.exec(address);
  if (query) return resolveQuery(query[1], options, ctx);
  throw fail('未知地址', 'OBJECT_INVALID_REF');
}

function searchResults(items) {
  return items.map((news) => ({
    ref: articleRef(news.url),
    text: newsText(news),
  }));
}

function searchFailure(error, started) {
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: {
      kind: 'api',
      message: sanitizeLine(error?.message).slice(0, 300) || '搜索失败',
    },
  };
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: 'alfa-google-news',
  displayName: 'ALFA Google 新闻搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['artificial intelligence', 'climate change'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = sanitizeLine(query);
        if (!q) throw fail('查询词不能为空', 'INVALID_QUERY');
        const raw = payload(await callTool(ctx, SOURCE_SEARCH, { query: q }, options?.signal));
        const news = normalizeNews(raw);
        if (news.length === 0 && resultItems(raw).length > 0) {
          throw fail('搜索结果缺少可解析的文章链接', 'UPSTREAM_ERROR');
        }
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: searchResults(news),
        };
      } catch (error) {
        return searchFailure(error, started);
      }
    },
  },
};
