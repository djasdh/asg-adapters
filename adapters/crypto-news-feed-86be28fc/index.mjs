const TOOL = 'crypto_get_latest_news';
const DEFAULT_LIMIT = 20;

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function textFrom(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const part = content.find(item => item?.type === 'text' && typeof item.text === 'string');
  return part?.text;
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw Object.assign(new Error('上游响应不是有效 JSON'), { code: 'OBJECT_UPSTREAM_ERROR' });
  }
}

function decode(value) {
  if (typeof value === 'string') return parseJson(value);
  return value;
}

function toUpstreamError(result) {
  const raw = textFrom(result);
  const message = typeof raw === 'string' && raw.trim() ? raw.trim().slice(0, 300) : '上游读取失败';
  const code = /x402|payment required|402/i.test(message) ? 'OBJECT_PAYMENT_REQUIRED' : 'OBJECT_UPSTREAM_ERROR';
  return Object.assign(new Error(message), { code });
}

function readPayload(result) {
  if (result?.isError) throw toUpstreamError(result);
  if (result?.structuredContent != null) return decode(result.structuredContent);
  const text = textFrom(result);
  if (typeof text !== 'string') throw Object.assign(new Error('上游响应缺少数据'), { code: 'OBJECT_UPSTREAM_ERROR' });
  return parseJson(text);
}

function isArticle(value) {
  return isObject(value) && typeof value.title === 'string' && typeof value.url === 'string';
}

function normalizeArticle(article) {
  const out = { title: article.title, url: article.url };
  if (typeof article.source === 'string') out.source = article.source;
  if (typeof article.publishedAt === 'string') out.publishedAt = article.publishedAt;
  if (isFiniteNumber(article.sentiment)) out.sentiment = article.sentiment;
  if (Array.isArray(article.mentionedTokens)) out.mentionedTokens = article.mentionedTokens.filter(item => typeof item === 'string');
  if (typeof article.category === 'string') out.category = article.category;
  return out;
}

function readArticles(payload) {
  if (!isObject(payload)) throw Object.assign(new Error('上游响应格式异常'), { code: 'OBJECT_UPSTREAM_ERROR' });
  const raw = payload.articles;
  if (!Array.isArray(raw)) throw Object.assign(new Error('上游响应缺少 articles'), { code: 'OBJECT_UPSTREAM_ERROR' });
  const articles = raw.filter(isArticle).map(normalizeArticle);
  if (raw.length > 0 && articles.length === 0) throw Object.assign(new Error('上游文章缺少必要字段'), { code: 'OBJECT_UPSTREAM_ERROR' });
  return articles;
}

function readTotal(payload, fallback) {
  const total = payload.total;
  if (isFiniteNumber(total)) return total;
  return fallback;
}

export async function resolve(address, options, ctx) {
  const match = /^news=(latest|token:([A-Za-z0-9]{1,20}))$/.exec(address);
  if (!match) throw Object.assign(new Error('未知地址'), { code: 'OBJECT_INVALID_REF' });
  const token = match[2] ? match[2].toUpperCase() : null;
  const args = { limit: DEFAULT_LIMIT };
  if (token) args.token = token;
  const result = await ctx.mcp.call(TOOL, args);
  const payload = readPayload(result);
  const articles = readArticles(payload);
  const total = readTotal(payload, articles.length);
  return { type: 'news', data: { token, total, articles } };
}
