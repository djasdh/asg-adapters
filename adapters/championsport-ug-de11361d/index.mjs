const PREFIX = 'championsport-ug-de11361d';
const SOURCE_GET_ARTICLE = `${PREFIX.replace(/-/g, '_')}_get_article`;
const SOURCE_LIST_LATEST = `${PREFIX.replace(/-/g, '_')}_list_latest_articles`;
const SOURCE_GET_TABLE = `${PREFIX.replace(/-/g, '_')}_get_upl_table`;
const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,199}$/i;
const NEWS_ADDR_RE = /^news=(latest|[a-z0-9][a-z0-9_-]{0,199})$/i;

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function invalidAddress(message = '未知地址') {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function formatError(message = '上游返回格式不符') {
  return Object.assign(new Error(message), { code: 'UPSTREAM_ERROR' });
}

function validSlug(value) {
  return typeof value === 'string' && SLUG_RE.test(value);
}

function slugFromUrl(value) {
  if (typeof value !== 'string' || !value) return null;
  try {
    const url = new URL(value, 'https://championsport.ug');
    const part = url.pathname.split('/').filter(Boolean).pop() || '';
    const slug = decodeURIComponent(part).replace(/\.(?:html?|php)$/i, '');
    return validSlug(slug) ? slug : null;
  } catch {
    return null;
  }
}

function itemSlug(item) {
  if (typeof item === 'string') return validSlug(item) ? item : slugFromUrl(item);
  if (!isObject(item)) return null;
  const keys = ['slug', 'articleSlug', 'article_slug', 'url', 'link', 'path'];
  for (const key of keys) {
    const value = item[key];
    if (validSlug(value)) return value;
    const fromUrl = slugFromUrl(value);
    if (fromUrl) return fromUrl;
  }
  return null;
}

function cleanText(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, 500);
}

function normalizeNewsItem(item) {
  const slug = itemSlug(item);
  if (!slug) return null;
  const rawTitle = isObject(item)
    ? item.title ?? item.headline ?? item.name
    : null;
  return {
    slug,
    ref: `${PREFIX}@news=${slug}`,
    text: cleanText(rawTitle) || slug
  };
}

function pickArticles(value, depth = 0) {
  if (Array.isArray(value)) return value;
  if (!isObject(value) || depth > 2) return null;
  for (const key of ['articles', 'items', 'results', 'data', 'payload']) {
    const found = pickArticles(value[key], depth + 1);
    if (found) return found;
  }
  return null;
}

function upstreamFailure(result) {
  const text = (Array.isArray(result?.content) ? result.content : [])
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .join(' ')
    .trim();
  const err = new Error(text ? `上游读取失败: ${text.slice(0, 300)}` : '上游读取失败');
  if (/unauth|auth required|forbidden|401|403/i.test(text)) {
    err.code = 'OBJECT_AUTH_REQUIRED';
  } else if (/not found|no such|404/i.test(text)) {
    err.code = 'OBJECT_NOT_FOUND';
  } else {
    err.code = 'UPSTREAM_ERROR';
  }
  return err;
}

function parsePayload(result) {
  let data = result?.structuredContent;
  if (data === undefined || data === null) {
    const text = (Array.isArray(result?.content) ? result.content : [])
      .filter((part) => part?.type === 'text' && typeof part.text === 'string')
      .map((part) => part.text)
      .join('\n')
      .trim();
    if (!text) throw formatError('上游未返回内容');
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  return data;
}

async function callTool(ctx, source, args) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (cause) {
    const message = cause?.message ? `上游调用失败: ${cause.message}` : '上游调用失败';
    throw Object.assign(new Error(message), { code: 'UPSTREAM_ERROR' });
  }
  if (result?.isError) throw upstreamFailure(result);
  return parsePayload(result);
}

function unwrapObject(data, key) {
  return isObject(data) && isObject(data[key]) ? data[key] : data;
}

async function fetchLatestArticles(ctx) {
  const data = await callTool(ctx, SOURCE_LIST_LATEST, {});
  const articles = pickArticles(data);
  if (!articles) throw formatError('无法识别最新文章列表');
  return articles;
}

async function loadArticle(slug, ctx) {
  let target = slug;
  if (target.toLowerCase() === 'latest') {
    const articles = await fetchLatestArticles(ctx);
    const first = articles.map(normalizeNewsItem).find(Boolean);
    if (!first) {
      throw Object.assign(new Error('没有可用的最新文章'), { code: 'OBJECT_NOT_FOUND' });
    }
    target = first.slug;
  }
  const data = unwrapObject(await callTool(ctx, SOURCE_GET_ARTICLE, { slug: target }), 'article');
  if (!isObject(data) || Object.keys(data).length === 0) throw formatError();
  return data;
}

async function loadTable(ctx) {
  const data = unwrapObject(await callTool(ctx, SOURCE_GET_TABLE, {}), 'table');
  if (!isObject(data) || Object.keys(data).length === 0) throw formatError();
  return data;
}

async function loadLatestCollection(ctx) {
  const articles = await fetchLatestArticles(ctx);
  const items = [];
  for (const article of articles) {
    const normalized = normalizeNewsItem(article);
    if (normalized) items.push({ ref: normalized.ref, text: normalized.text });
  }
  if (articles.length > 0 && items.length === 0) {
    throw formatError('最新文章缺少可用 slug');
  }
  return { items };
}

export async function resolve(address, options, ctx) {
  if (typeof address !== 'string') throw invalidAddress();
  if (address === 'table=upl') {
    return { type: 'table', data: await loadTable(ctx) };
  }
  if (address === 'latest=news') {
    return { type: 'collection', data: await loadLatestCollection(ctx) };
  }
  const match = NEWS_ADDR_RE.exec(address);
  if (match) {
    return { type: 'news', data: await loadArticle(match[1], ctx) };
  }
  throw invalidAddress();
}
