const ADAPTER_ID = 'indonesian-news-153b2edf';
const SOURCE_LATEST_NEWS = 'indonesian_news_latest_news';
const SOURCE_SEARCH_HEADLINES = 'indonesian_news_search_headlines';
const SOURCE_GET_ARTICLE = 'indonesian_news_get_article';

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function objectNotFound(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_NOT_FOUND' });
}

function upstreamError(message) {
  return Object.assign(new Error(message), { code: 'UPSTREAM_ERROR' });
}

function authError(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_AUTH_REQUIRED' });
}

function errorText(error) {
  return error instanceof Error ? error.message : String(error ?? '');
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function extractText(result) {
  const content = result && Array.isArray(result.content) ? result.content : [];
  for (const part of content) {
    if (part && part.type === 'text' && typeof part.text === 'string' && part.text.trim()) {
      return part.text;
    }
  }
  return '';
}

function toolError(result) {
  const message = oneLine(extractText(result)) || '上游工具调用失败';
  if (/unauthori[sz]ed|forbidden|token|401|403/i.test(message)) return authError(message);
  return upstreamError(message);
}

function hasPayloadKeys(value) {
  return ['count', 'items', 'error', 'title', 'url', 'content'].some((key) => key in value);
}

function parseJsonObject(text) {
  try {
    const value = JSON.parse(text);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {
    // 无效 JSON 统一按上游错误处理。
  }
  throw upstreamError('上游返回的内容不是有效 JSON 对象');
}

function parsePayload(result) {
  const structured = result && result.structuredContent;
  if (structured && typeof structured === 'object' && !Array.isArray(structured)) {
    if (hasPayloadKeys(structured)) return structured;
    if (typeof structured.result === 'string') return parseJsonObject(structured.result);
  }
  const text = extractText(result);
  if (text) return parseJsonObject(text);
  throw upstreamError('上游未返回可解析的数据');
}

async function callJson(ctx, source, args) {
  const result = await ctx.mcp.call(source, args);
  if (!result || result.isError) throw toolError(result || {});
  return parsePayload(result);
}

function canonicalUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) throw invalidRef('文章 URL 无效');
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw invalidRef('文章 URL 无效');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw invalidRef('文章 URL 仅支持 http/https');
  }
  parsed.hash = '';
  return parsed.href;
}

function articleRef(rawUrl) {
  return `${ADAPTER_ID}@article=${encodeURIComponent(canonicalUrl(rawUrl))}`;
}

function articleUrlFromAddress(value) {
  let raw = value;
  try {
    raw = decodeURIComponent(value);
  } catch {
    raw = value;
  }
  return canonicalUrl(raw);
}

function rowText(item) {
  const title = oneLine(item.title);
  const meta = [oneLine(item.source), oneLine(item.published_at ?? item.published)]
    .filter(Boolean)
    .join(' · ');
  if (title && meta) return `${title} — ${meta}`;
  return title || meta || oneLine(item.url);
}

function toArticleRow(item) {
  if (!item || typeof item.url !== 'string') return null;
  try {
    const row = { ref: articleRef(item.url), text: rowText(item) };
    const version = oneLine(item.published_at ?? item.published);
    if (version) row.version = version;
    return row;
  } catch {
    return null;
  }
}

function articleRows(items) {
  const rows = [];
  for (const item of Array.isArray(items) ? items : []) {
    const row = toArticleRow(item);
    if (row) rows.push(row);
  }
  return rows;
}

function errorList(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry) => typeof entry === 'string')
    .map((entry) => oneLine(entry))
    .filter(Boolean)
    .slice(0, 5);
}

function validateArticle(payload) {
  if (typeof payload.error === 'string' && oneLine(payload.error)) {
    throw objectNotFound(oneLine(payload.error));
  }
  const hasTitle = typeof payload.title === 'string' && oneLine(payload.title);
  const hasUrl = typeof payload.url === 'string' && oneLine(payload.url);
  if (!hasTitle || !hasUrl) throw upstreamError('文章响应缺少标题或 URL');
}

async function resolveLatest(ctx) {
  const payload = await callJson(ctx, SOURCE_LATEST_NEWS, { limit: 20 });
  if (!Array.isArray(payload.items)) throw upstreamError('最新新闻响应缺少 items');
  const rows = articleRows(payload.items);
  const errors = errorList(payload.errors);
  if (!rows.length && errors.length) throw upstreamError(`读取最新新闻失败：${errors[0]}`);
  const data = { count: rows.length, items: rows };
  if (errors.length) data.errors = errors;
  return { type: 'news', data };
}

async function resolveArticle(value, ctx) {
  const url = articleUrlFromAddress(value);
  const payload = await callJson(ctx, SOURCE_GET_ARTICLE, { url });
  validateArticle(payload);
  return { type: 'article', data: payload };
}

export async function resolve(address, _options, ctx) {
  const value = typeof address === 'string' ? address : '';
  if (value === 'news=latest') return resolveLatest(ctx);
  const match = /^article=(.+)$/.exec(value);
  if (match) return resolveArticle(match[1], ctx);
  throw invalidRef('未知地址；支持 news=latest 或 article=<URL 编码的文章链接>');
}

function searchLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 1) return 10;
  return Math.min(Math.trunc(number), 30);
}

function searchRows(payload) {
  if (typeof payload.error === 'string' && oneLine(payload.error)) {
    throw upstreamError(oneLine(payload.error));
  }
  if (!Array.isArray(payload.items)) throw upstreamError('搜索响应缺少 items');
  return articleRows(payload.items);
}

async function runSearch(query, options, ctx) {
  const keyword = oneLine(query);
  if (!keyword) return [];
  const limit = searchLimit(options && options.recallLimit);
  const payload = await callJson(ctx, SOURCE_SEARCH_HEADLINES, { keyword, limit });
  return searchRows(payload).slice(0, limit);
}

export const engine = {
  id: 'gateway.search:indonesian-news-153b2edf',
  group: 'gateway.search',
  name: 'indonesian-news-153b2edf',
  displayName: 'Indonesian News 头条搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['inflasi', 'pemilu', 'Gibran']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      try {
        const results = await runSearch(query, options, ctx);
        return { ok: true, latencyMs: Date.now() - startedAt, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: {
            kind: 'api',
            message: oneLine(errorText(error)) || '搜索失败'
          }
        };
      }
    }
  }
};
