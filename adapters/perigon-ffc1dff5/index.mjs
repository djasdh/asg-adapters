const ADAPTER_ID = 'perigon-ffc1dff5';
const TOOL_NEWS = 'search_news';
const TOOL_COMPANIES = 'search_companies';
const DEFAULT_SIZE = 20;

function fail(message, code) {
  throw Object.assign(new Error(message), code ? { code } : {});
}

function invalidRef(message = '无效的 Perigon 地址') {
  fail(message, 'OBJECT_INVALID_REF');
}

function authCode(message) {
  return /\b(401|403)\b|unauthori[sz]ed|forbidden|authentication|access token|api key|credential/i.test(message)
    ? 'OBJECT_AUTH_REQUIRED'
    : undefined;
}

function cleanText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function firstValue(...values) {
  for (const value of values) {
    if (value === undefined || value === null || value === '') continue;
    return value;
  }
  return undefined;
}

function extractPayload(result) {
  if (!result) fail('上游未返回结果');
  if (result.isError) {
    const message = result.content?.find?.((item) => item?.type === 'text')?.text || 'Perigon 上游调用失败';
    fail(message, authCode(message));
  }
  if (result.structuredContent !== undefined) return result.structuredContent;
  const text = result.content?.find?.((item) => item?.type === 'text')?.text;
  if (!text) fail('Perigon 上游返回为空');
  try {
    return JSON.parse(text);
  } catch {
    fail('Perigon 上游返回了无法解析的内容');
  }
}

async function callUpstream(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    const message = cleanText(firstValue(error?.message, String(error ?? ''))) || 'Perigon 上游调用失败';
    fail(message, authCode(message));
  }
  return extractPayload(result);
}

const LIST_KEYS = ['articles', 'results', 'items', 'hits', 'companies', 'data'];

function findArrayList(value) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return null;
  for (const key of LIST_KEYS) {
    if (Array.isArray(value[key])) return value[key];
  }
  return null;
}

function pickList(payload) {
  return findArrayList(payload) || findArrayList(payload?.data) || [];
}

function pickTotal(payload) {
  const values = [payload?.total, payload?.count, payload?.totalCount, payload?.meta?.total, payload?.data?.total];
  for (const value of values) {
    const n = Number(value);
    if (Number.isFinite(n) && n >= 0) return n;
  }
  return null;
}

function getArticleId(article) {
  const id = firstValue(article?.articleId, article?.article_id, article?.id);
  if (typeof id !== 'string' && typeof id !== 'number') return null;
  const value = String(id).trim();
  return value || null;
}

function articleTitle(article) {
  return cleanText(firstValue(article?.title, article?.headline, article?.name)) || '未命名文章';
}

function articleSummary(article) {
  return cleanText(firstValue(article?.description, article?.summary, article?.snippet, article?.content));
}

function articleText(article) {
  const title = articleTitle(article);
  const sourceValue = firstValue(
    article?.source?.name,
    article?.sourceName,
    typeof article?.source === 'string' ? article.source : undefined,
  );
  const source = cleanText(sourceValue);
  const date = cleanText(firstValue(article?.publishedAt, article?.published, article?.pubDate, article?.date));
  const summary = articleSummary(article);
  let text = title;
  if (source || date) text += ` — ${[source, date].filter(Boolean).join(' · ')}`;
  if (summary) text += ` — ${summary}`;
  return cleanText(text).slice(0, 600);
}

function articleRef(id) {
  return `${ADAPTER_ID}@article=${encodeURIComponent(id)}`;
}

function newsRef(query, page, size) {
  let ref = `${ADAPTER_ID}@news=${encodeURIComponent(query)}`;
  if (page > 1) ref += `&page=${page}`;
  if (size !== DEFAULT_SIZE) ref += `&size=${size}`;
  return ref;
}

function parsePositiveInt(raw, fallback, max) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) return fallback;
  return max ? Math.min(n, max) : n;
}

function parseArticleAddress(address) {
  const match = /^article=([^&]+)$/.exec(address);
  if (!match) invalidRef('文章地址应形如 article=<articleId>');
  let id;
  try {
    id = decodeURIComponent(match[1]).trim();
  } catch {
    invalidRef('文章 ID 编码无效');
  }
  if (!id || /\s/.test(id)) invalidRef('文章 ID 无效');
  return id;
}

function parseNewsAddress(address) {
  const match = /^news=(.+)$/.exec(address);
  if (!match) invalidRef('新闻地址应形如 news=<查询词>');
  const [encodedQuery, ...rest] = match[1].split('&');
  let query;
  try {
    query = decodeURIComponent(encodedQuery).trim();
  } catch {
    invalidRef('查询词编码无效');
  }
  if (!query) invalidRef('查询词不能为空');
  const params = {};
  for (const item of rest) {
    const eq = item.indexOf('=');
    if (eq < 1) invalidRef('分页参数无效');
    params[item.slice(0, eq)] = item.slice(eq + 1);
  }
  const unknown = Object.keys(params).find((key) => key !== 'page' && key !== 'size');
  if (unknown) invalidRef(`不支持的参数 ${unknown}`);
  return {
    query,
    page: parsePositiveInt(params.page, 1),
    size: parsePositiveInt(params.size, DEFAULT_SIZE, 50),
  };
}

function normalizeDomain(value) {
  return cleanText(value)
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\/.*$/, '')
    .replace(/:\d+$/, '');
}

function parseCompanyAddress(address) {
  const match = /^company=([^&]+)$/.exec(address);
  if (!match) invalidRef('公司地址应形如 company=<domain>');
  let raw;
  try {
    raw = decodeURIComponent(match[1]);
  } catch {
    invalidRef('公司域名编码无效');
  }
  const domain = normalizeDomain(raw);
  if (!/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/.test(domain)) invalidRef('公司域名格式无效');
  return domain;
}

function companyMatches(company, domain) {
  const candidates = [company?.domain, company?.primaryDomain, company?.website, company?.url];
  return candidates.some((value) => normalizeDomain(value) === domain);
}

function buildCollection(payload, query, page, size) {
  const list = pickList(payload);
  const items = [];
  for (const article of list) {
    const id = getArticleId(article);
    if (!id) continue;
    items.push({ ref: articleRef(id), text: articleText(article) });
  }
  const total = pickTotal(payload);
  const links = {};
  if (page > 1) links.prev = { ref: newsRef(query, page - 1, size), text: '上一页' };
  const hasNext = total !== null ? page * size < total : list.length >= size;
  if (hasNext && items.length > 0) links.next = { ref: newsRef(query, page + 1, size), text: '下一页' };
  return { type: 'collection', data: { query, page, size, total, items }, links };
}

async function resolveNews(address, ctx) {
  const { query, page, size } = parseNewsAddress(address);
  const payload = await callUpstream(ctx, TOOL_NEWS, { query, page, size });
  return buildCollection(payload, query, page, size);
}

async function resolveArticle(address, ctx) {
  const id = parseArticleAddress(address);
  const payload = await callUpstream(ctx, TOOL_NEWS, { articleId: id, size: 1 });
  const found = pickList(payload).find((article) => getArticleId(article) === id);
  if (!found) fail(`未找到文章 ${id}`, 'OBJECT_NOT_FOUND');
  return { type: 'article', data: found };
}

async function resolveCompany(address, ctx) {
  const domain = parseCompanyAddress(address);
  const payload = await callUpstream(ctx, TOOL_COMPANIES, { query: domain });
  const company = pickList(payload).find((item) => companyMatches(item, domain));
  if (!company) fail(`未找到公司 ${domain}`, 'OBJECT_NOT_FOUND');
  const name = cleanText(firstValue(company.name, company.displayName, domain)) || domain;
  const links = { news: { ref: newsRef(name, 1, DEFAULT_SIZE), text: `关于 ${name} 的新闻` } };
  return { type: 'company', data: company, links };
}

export async function resolve(address, options, ctx) {
  if (typeof address !== 'string') invalidRef();
  if (address.startsWith('news=')) return resolveNews(address, ctx);
  if (address.startsWith('article=')) return resolveArticle(address, ctx);
  if (address.startsWith('company=')) return resolveCompany(address, ctx);
  invalidRef();
}

function clampInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

function searchError(started, error) {
  const fallback = 'Perigon 搜索失败';
  const raw = firstValue(error?.message, error ? String(error) : '', fallback);
  const message = cleanText(raw) || fallback;
  return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message } };
}

export const engine = {
  id: 'gateway.search:perigon-ffc1dff5',
  group: 'gateway.search',
  name: 'perigon',
  displayName: 'Perigon 新闻搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['climate change policy', 'artificial intelligence regulation', 'semiconductor supply chain'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const q = cleanText(query);
      if (!q) return searchError(started, new Error('查询词不能为空'));
      try {
        const limit = clampInt(options?.recallLimit, 10, 1, 20);
        const payload = await callUpstream(ctx, TOOL_NEWS, { query: q, page: 1, size: limit });
        const results = [];
        for (const article of pickList(payload).slice(0, limit)) {
          const id = getArticleId(article);
          if (id) results.push({ ref: articleRef(id), text: articleText(article) });
        }
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return searchError(started, error);
      }
    },
  },
};
