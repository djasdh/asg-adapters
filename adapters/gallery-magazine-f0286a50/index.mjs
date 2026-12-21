const NS = 'gallery-magazine-f0286a50';
const PAGE_SIZE = 20;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._~-]*$/;
const PAGE_RE = /^[1-9][0-9]*$/;

const SOURCES = {
  getArticle: 'gallery_magazine_get_article',
  listArticles: 'gallery_magazine_list_articles',
  getIssue: 'gallery_magazine_get_issue',
  listIssues: 'gallery_magazine_list_issues',
};

const ARTICLE_KEYS = ['slug', 'id'];
const ISSUE_KEYS = ['number', 'id'];

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function contentText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function parsePayload(result) {
  if (result?.isError) {
    const message = contentText(result) || '上游读取失败';
    if (/unauthori[sz]ed|forbidden|401|403|auth/i.test(message)) {
      fail('OBJECT_AUTH_REQUIRED', message);
    }
    if (/not[ -]?found|404|不存在|未找到/i.test(message)) {
      fail('OBJECT_NOT_FOUND', message);
    }
    fail('OBJECT_UPSTREAM_ERROR', message);
  }
  if (result?.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = contentText(result);
  if (!text) fail('OBJECT_UPSTREAM_ERROR', '上游未返回内容');
  try {
    return JSON.parse(text);
  } catch {
    fail('OBJECT_UPSTREAM_ERROR', '上游返回内容不是 JSON');
  }
}

async function call(source, args, ctx, signal) {
  const result = await ctx.mcp.call(source, args, { signal });
  return parsePayload(result);
}

function unwrapRecord(data, key) {
  if (!data || typeof data !== 'object') {
    fail('OBJECT_UPSTREAM_ERROR', '上游返回格式异常');
  }
  const candidate = data[key] ?? data.data?.[key] ?? data.data ?? data;
  if (
    candidate == null ||
    (typeof candidate === 'object' && !Array.isArray(candidate) && Object.keys(candidate).length === 0)
  ) {
    fail('OBJECT_NOT_FOUND', '未找到对应记录');
  }
  if (typeof candidate !== 'object' || Array.isArray(candidate)) {
    fail('OBJECT_UPSTREAM_ERROR', '上游返回格式异常');
  }
  return candidate;
}

function numberOrString(raw) {
  if (!/^\d+$/.test(raw)) return raw;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : raw;
}

async function resolveArticle(raw, ctx, signal) {
  if (!ID_RE.test(raw)) fail('OBJECT_INVALID_REF', '文章标识格式无效');
  const data = await call(SOURCES.getArticle, { slug: raw }, ctx, signal);
  return { type: 'article', data: unwrapRecord(data, 'article') };
}

async function resolveIssue(raw, ctx, signal) {
  if (!ID_RE.test(raw)) fail('OBJECT_INVALID_REF', '刊期标识格式无效');
  const value = numberOrString(raw);
  const args = typeof value === 'number' ? { number: value } : { slug: value };
  const data = await call(SOURCES.getIssue, args, ctx, signal);
  return { type: 'issue', data: unwrapRecord(data, 'issue') };
}

function extractList(data, keys) {
  const holders = [data, data?.data].filter((holder) => holder && typeof holder === 'object');
  for (const holder of holders) {
    if (Array.isArray(holder)) return { items: holder, meta: {} };
    for (const key of keys) {
      if (Array.isArray(holder[key])) return { items: holder[key], meta: holder };
    }
    if (Array.isArray(holder.items)) return { items: holder.items, meta: holder };
  }
  fail('OBJECT_UPSTREAM_ERROR', '列表响应格式异常');
}

function idOf(item, keys) {
  if (!item || typeof item !== 'object') return null;
  for (const key of keys) {
    const value = item[key];
    if ((typeof value === 'string' || typeof value === 'number') && ID_RE.test(String(value))) {
      return String(value);
    }
  }
  return null;
}

function titleOf(item) {
  for (const key of ['title', 'name', 'headline']) {
    const value = item?.[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return undefined;
}

function toRef(kind, item, keys) {
  const id = idOf(item, keys);
  if (!id) return null;
  const text = titleOf(item);
  return text ? { ref: `${NS}@${kind}=${id}`, text } : { ref: `${NS}@${kind}=${id}` };
}

function metaNumber(meta, keys) {
  for (const key of keys) {
    const value = meta?.[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return null;
}

function pageLinks(kind, page, received, meta) {
  const links = {};
  if (page > 1) links.prev = { ref: `${NS}@${kind}=${page - 1}`, text: '上一页' };
  const total = metaNumber(meta, ['total', 'totalCount', 'count']);
  const hasNext = total !== null ? page * PAGE_SIZE < total : received === PAGE_SIZE;
  if (hasNext) links.next = { ref: `${NS}@${kind}=${page + 1}`, text: '下一页' };
  return links;
}

async function resolveCollection(kind, raw, ctx, signal) {
  if (!PAGE_RE.test(raw)) fail('OBJECT_INVALID_REF', '页码格式无效');
  const page = Number(raw);
  if (!Number.isSafeInteger(page)) fail('OBJECT_INVALID_REF', '页码超出范围');
  const isArticles = kind === 'articles';
  const source = isArticles ? SOURCES.listArticles : SOURCES.listIssues;
  const args = { limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE };
  const data = await call(source, args, ctx, signal);
  const { items, meta } = extractList(data, isArticles ? ['articles'] : ['issues']);
  const keys = isArticles ? ARTICLE_KEYS : ISSUE_KEYS;
  const itemKind = isArticles ? 'article' : 'issue';
  const refs = items.map((item) => toRef(itemKind, item, keys)).filter(Boolean);
  return {
    type: 'collection',
    data: { items: refs },
    links: pageLinks(kind, page, items.length, meta),
  };
}

export async function resolve(address, { signal } = {}, ctx) {
  const match = /^(article|issue|articles|issues)=(.+)$/.exec(address);
  if (!match) fail('OBJECT_INVALID_REF', '未知地址');
  const [, kind, raw] = match;
  if (kind === 'article') return resolveArticle(raw, ctx, signal);
  if (kind === 'issue') return resolveIssue(raw, ctx, signal);
  return resolveCollection(kind, raw, ctx, signal);
}
