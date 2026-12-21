const PREFIX = 'pandawed@';
const ENGINE_ID = 'gateway.search:pandawed-chinese-flashcards-hsk-9de0c37f';

function codedError(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function cleanText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function resultText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const textPart = content.find((part) => part?.type === 'text' && typeof part.text === 'string');
  return cleanText(textPart?.text ?? content[0]?.text ?? '');
}

function rawFromResult(result) {
  if (result?.isError) {
    const message = resultText(result) || '上游读取失败';
    if (/401|403|unauthor|forbidden|auth/i.test(message)) {
      throw codedError(message, 'OBJECT_AUTH_REQUIRED');
    }
    if (/404|not found|не найден/i.test(message)) {
      throw codedError(message, 'OBJECT_NOT_FOUND');
    }
    throw new Error(message);
  }
  if (result?.structuredContent !== undefined) return result.structuredContent;
  const text = resultText(result);
  if (!text) throw new Error('上游未返回内容');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function callTool(name, args, ctx) {
  const result = await ctx.mcp.call(name, args);
  return rawFromResult(result);
}

function itemsFrom(raw) {
  if (Array.isArray(raw)) return raw;
  if (!raw || typeof raw !== 'object') throw new Error('无法解析文章列表');
  const candidates = [
    raw.articles,
    raw.items,
    raw.results,
    raw.data?.articles,
    raw.data?.items,
    raw.data?.results
  ];
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) return candidate;
  }
  throw new Error('无法解析文章列表');
}

function slugFromUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  let pathname;
  try {
    pathname = new URL(value, 'https://pandawed.ru').pathname;
  } catch {
    return '';
  }
  const parts = pathname.split('/').filter(Boolean);
  if (!parts.length) return '';
  const last = parts[parts.length - 1].replace(/\.html?$/i, '');
  try {
    return decodeURIComponent(last).trim();
  } catch {
    return last.trim();
  }
}

function slugFromItem(item) {
  if (!item || typeof item !== 'object') return '';
  if (typeof item.slug === 'string' && item.slug.trim()) return item.slug.trim();
  for (const key of ['url', 'link', 'path']) {
    const slug = slugFromUrl(item[key]);
    if (slug) return slug;
  }
  return '';
}

function itemText(item, slug) {
  const title = cleanText(item?.title ?? item?.name ?? item?.headline ?? '');
  const summary = cleanText(item?.description ?? item?.excerpt ?? item?.summary ?? '');
  if (title && summary) return `${title} — ${summary}`;
  return title || summary || slug;
}

function articleRef(slug) {
  return `${PREFIX}article=${encodeURIComponent(slug)}`;
}

function recordsFrom(raw) {
  const records = [];
  for (const item of itemsFrom(raw)) {
    const slug = slugFromItem(item);
    if (!slug) continue;
    records.push({ ref: articleRef(slug), text: itemText(item, slug) });
  }
  return records;
}

function normalizeArticle(raw, slug) {
  if (raw == null) throw codedError('文章不存在', 'OBJECT_NOT_FOUND');
  if (typeof raw === 'string') return { slug, content: raw };
  if (typeof raw !== 'object') throw new Error('上游文章格式无法解析');
  const article = raw.article && typeof raw.article === 'object' ? raw.article : raw;
  if (!article || typeof article !== 'object') throw new Error('上游文章格式无法解析');
  return article;
}

async function fetchArticle(slug, ctx) {
  const raw = await callTool('pandawed_get_article', { slug }, ctx);
  return normalizeArticle(raw, slug);
}

async function fetchByQuery(query, ctx) {
  const raw = await callTool('pandawed_search_articles', { query }, ctx);
  for (const item of itemsFrom(raw)) {
    const slug = slugFromItem(item);
    if (slug) return fetchArticle(slug, ctx);
  }
  throw codedError('未找到匹配文章', 'OBJECT_NOT_FOUND');
}

function decodeLocator(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw codedError('文章地址编码无效', 'OBJECT_INVALID_REF');
  }
}

async function resolveArticle(locator, ctx) {
  if (locator.startsWith('query:')) {
    const query = cleanText(locator.slice('query:'.length));
    if (!query) throw codedError('搜索关键词为空', 'OBJECT_INVALID_REF');
    const data = await fetchByQuery(query, ctx);
    return { type: 'article', data };
  }
  const slug = locator.trim();
  if (!slug) throw codedError('文章 slug 为空', 'OBJECT_INVALID_REF');
  const data = await fetchArticle(slug, ctx);
  return { type: 'article', data };
}

export async function resolve(address, { signal, version }, ctx) {
  if (address === 'articles=all') {
    const raw = await callTool('pandawed_list_articles', {}, ctx);
    return { type: 'collection', data: { items: recordsFrom(raw) } };
  }
  const match = /^article=(.+)$/.exec(address);
  if (!match) throw codedError('未知地址', 'OBJECT_INVALID_REF');
  return resolveArticle(decodeLocator(match[1]), ctx);
}

function resultLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 10;
  return Math.max(1, Math.min(30, Math.floor(number)));
}

function failedSearch(started, error) {
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: { kind: 'api', message: cleanText(error?.message) || '搜索失败' }
  };
}

export const engine = {
  id: ENGINE_ID,
  group: 'gateway.search',
  name: 'pandawed',
  displayName: 'Pandawed 文章搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['тоны', 'HSK 3.0', 'грамматика китайского языка']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const text = cleanText(query);
        if (!text) throw new Error('搜索关键词为空');
        const raw = await callTool('pandawed_search_articles', { query: text }, ctx);
        const limit = resultLimit(options?.recallLimit);
        const results = recordsFrom(raw).slice(0, limit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return failedSearch(started, error);
      }
    }
  }
};
