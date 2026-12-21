const ADAPTER_ID = 'plainreference-8b9f5fbe';
const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;
const ARTICLE_PATH_RE = /(?:^|\/)articles\/([a-z0-9][a-z0-9-]*)\/?(?:[?#].*)?$/;

const ref = (type, id) => `${ADAPTER_ID}@${type}=${id}`;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isSlug(value) {
  return typeof value === 'string' && SLUG_RE.test(value);
}

function toolText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const parts = [];
  for (const item of content) {
    if (item?.type === 'text' && typeof item.text === 'string') parts.push(item.text);
  }
  return parts.join('\n');
}

function readTool(result) {
  if (result?.isError) throw fail(toolText(result) || '上游工具返回错误');
  if (result?.structuredContent !== undefined) return result.structuredContent;
  const text = toolText(result);
  if (!text) throw fail('上游未返回内容');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function callTool(ctx, source, args) {
  const result = await ctx.mcp.call(source, args);
  return readTool(result);
}

function unwrap(data, key) {
  if (isObject(data) && isObject(data[key])) return data[key];
  return data;
}

function normalizeArticle(data, slug) {
  const article = unwrap(data, 'article');
  if (isObject(article)) return article;
  const text = isObject(data) && typeof data.text === 'string' ? data.text : '';
  if (text.trim()) return { slug, content: text };
  throw fail('文章响应格式无法识别');
}

function documentData(data, slug) {
  const article = normalizeArticle(data, slug);
  const content =
    article.content ??
    article.markdown ??
    article.body ??
    article.text ??
    data?.content ??
    data?.markdown ??
    data?.text;
  if (typeof content !== 'string' || !content.trim()) {
    throw fail('文章不包含可读正文', 'OBJECT_NOT_FOUND');
  }
  const title = article.title ?? article.name ?? data?.title ?? slug;
  return { slug, title, content };
}

async function resolveArticle(id, ctx) {
  if (!isSlug(id)) throw fail('无效的文章地址', 'OBJECT_INVALID_REF');
  const raw = await callTool(ctx, 'plainreference_get_article', { slug: id });
  return { type: 'article', data: normalizeArticle(raw, id) };
}

async function resolveDocument(id, ctx) {
  if (!isSlug(id)) throw fail('无效的文档地址', 'OBJECT_INVALID_REF');
  const raw = await callTool(ctx, 'plainreference_get_article', { slug: id });
  return { type: 'document', data: documentData(raw, id) };
}

function slugify(value) {
  return String(value).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function slugFromUrl(value) {
  if (typeof value !== 'string') return null;
  const match = ARTICLE_PATH_RE.exec(value);
  return match ? match[1] : null;
}

function articleSlugFromValue(value) {
  if (isSlug(value)) return value;
  return slugFromUrl(value);
}

function datasetFiles(item) {
  const files = item.files ?? item.downloads ?? item.resources;
  return Array.isArray(files) ? files : [];
}

function fileKey(file) {
  const value = isObject(file)
    ? file.name ?? file.filename ?? file.url ?? file.path ?? file.href
    : file;
  if (typeof value !== 'string' || !value) return null;
  const base = value.split('/').pop().split('?')[0].replace(/\.(csv|json|md|txt)$/i, '');
  return slugify(base);
}

function addSlug(keys, value) {
  if (typeof value !== 'string' || !value) return;
  keys.add(slugify(value));
  const slug = slugFromUrl(value);
  if (slug) keys.add(slug);
}

function datasetKeys(item) {
  const keys = new Set();
  for (const value of [item.id, item.slug, item.name, item.title, item.url, item.path]) {
    addSlug(keys, value);
  }
  for (const file of datasetFiles(item)) {
    const key = fileKey(file);
    if (key) keys.add(key);
  }
  return keys;
}

function datasetList(data) {
  if (Array.isArray(data)) return data;
  if (!isObject(data)) return [];
  const list = data.datasets ?? data.items ?? data.results;
  return Array.isArray(list) ? list : [];
}

function matchesDataset(item, id) {
  return isObject(item) && datasetKeys(item).has(id);
}

function findDataset(data, id) {
  const list = datasetList(data);
  const exact = list.find((item) => matchesDataset(item, id));
  if (exact) return exact;
  const base = id.replace(/-\d{4}-\d{2}$/, '');
  if (base === id) return null;
  return list.find((item) => matchesDataset(item, base)) ?? null;
}

function datasetLinks(item) {
  for (const value of [item.article, item.page, item.url, item.path]) {
    const slug = articleSlugFromValue(value);
    if (!slug) continue;
    return { article: { ref: ref('article', slug), text: item.title ?? slug } };
  }
  return null;
}

async function resolveDataset(id, ctx) {
  if (!isSlug(id)) throw fail('无效的数据集地址', 'OBJECT_INVALID_REF');
  const raw = await callTool(ctx, 'plainreference_list_datasets', {});
  const item = findDataset(raw, id);
  if (!item) throw fail('未找到数据集', 'OBJECT_NOT_FOUND');
  const result = { type: 'dataset', data: item };
  const links = datasetLinks(item);
  if (links) result.links = links;
  return result;
}

function cleanText(parts) {
  const output = [];
  for (const value of parts) {
    if (typeof value !== 'string') continue;
    const text = value.replace(/\s+/g, ' ').trim();
    if (text) output.push(text);
  }
  return output.join(' · ');
}

function truncate(text, max) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function searchText(item, slug) {
  const title = truncate(cleanText([item.title, item.name, slug]), 120);
  const detail = truncate(
    cleanText([item.summary, item.description, item.snippet, item.excerpt, item.content]),
    320
  );
  return detail ? `${title} — ${detail}` : title;
}

function searchItems(data) {
  if (Array.isArray(data)) return data;
  if (!isObject(data)) return [];
  for (const key of ['results', 'items', 'articles', 'documents', 'data']) {
    const value = data[key];
    if (Array.isArray(value)) return value;
  }
  return [];
}

function isArticleType(item) {
  const type = String(item.type ?? item.kind ?? '').toLowerCase();
  return !type || type === 'article' || type === 'document';
}

function articleSlug(item) {
  if (!isObject(item) || !isArticleType(item)) return null;
  const direct = [item.slug, item.id].find(isSlug);
  if (direct) return direct;
  for (const value of [item.url, item.uri, item.path, item.ref]) {
    const slug = slugFromUrl(value);
    if (slug) return slug;
  }
  return null;
}

function searchLimit(options) {
  const limit = options?.recallLimit;
  return Number.isInteger(limit) && limit > 0 ? limit : 10;
}

function toSearchResults(items, limit) {
  const results = [];
  const seen = new Set();
  for (const item of items) {
    if (results.length >= limit) break;
    const slug = articleSlug(item);
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    results.push({ ref: ref('article', slug), text: searchText(item, slug) });
  }
  return results;
}

async function runSearch(query, options, ctx) {
  const started = Date.now();
  try {
    const q = String(query ?? '').trim();
    if (!q) throw fail('查询不能为空');
    const raw = await callTool(ctx, 'plainreference_search_reference', { query: q });
    const results = toSearchResults(searchItems(raw), searchLimit(options));
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: error?.message ?? String(error) }
    };
  }
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'PlainReference 搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['MCP protocol revisions', 'AGENTS.md', 'RTX 3090 local LLM benchmarks']
    }
  ],
  runtime: {
    kind: 'search',
    search: runSearch
  }
};

export async function resolve(address, _meta, ctx) {
  const at = typeof address === 'string' ? address.indexOf('=') : -1;
  if (at <= 0) throw fail('未知地址', 'OBJECT_INVALID_REF');
  const type = address.slice(0, at);
  const id = address.slice(at + 1);
  if (type === 'article') return resolveArticle(id, ctx);
  if (type === 'dataset') return resolveDataset(id, ctx);
  if (type === 'document') return resolveDocument(id, ctx);
  throw fail('未知对象类型', 'OBJECT_INVALID_REF');
}
