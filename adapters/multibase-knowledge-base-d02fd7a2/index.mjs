const ADAPTER = 'multibase-knowledge-base-d02fd7a2';

const SRC = {
  searchKb: 'multibase_kb_search_kb',
  searchApi: 'multibase_kb_search_api',
  getArticle: 'multibase_kb_get_article',
  getApiOperation: 'multibase_kb_get_api_operation',
};

const ARTICLE_KEYS = ['article', 'result', 'data', 'entry'];
const API_KEYS = ['operation', 'result', 'data'];
const ARTICLE_FIELDS = ['slug', 'title', 'content', 'markdown', 'body', 'html', 'text', 'url'];
const API_FIELDS = ['operationId', 'operationSlug', 'slug', 'method', 'path', 'summary', 'markdown', 'content', 'url'];
const LIST_KEYS = ['results', 'articles', 'operations', 'items', 'entries', 'data'];

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function asText(value) {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number') return String(value);
  return '';
}

function hasAny(object, fields) {
  return fields.some((field) => asText(object[field]) !== '');
}

function classify(message) {
  const text = String(message);
  if (/not[\s_-]*found|404|no such|不存在/i.test(text)) return 'OBJECT_NOT_FOUND';
  if (/unauthor|forbidden|401|403|auth/i.test(text)) return 'OBJECT_AUTH_REQUIRED';
  return undefined;
}

function textContent(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  const block = blocks.find((item) => item?.type === 'text' && typeof item.text === 'string');
  return block?.text?.trim() || '';
}

function resultMessage(result) {
  const text = textContent(result);
  if (text) return text;
  const error = result?.error;
  if (typeof error === 'string') return error;
  return isRecord(error) ? asText(error.message) : '';
}

function unwrapStructured(result) {
  const value = result?.structuredContent;
  return value && typeof value === 'object' && Object.keys(value).length > 0 ? value : null;
}

function tryJson(text) {
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

function readResult(result, label, allowText = false) {
  if (result?.isError) {
    const message = resultMessage(result) || `${label}失败`;
    throw fail(message, classify(message));
  }
  const structured = unwrapStructured(result);
  if (structured) return structured;
  const text = textContent(result);
  if (!text) throw fail(`${label}未返回内容`);
  const parsed = tryJson(text);
  if (parsed) return parsed;
  if (allowText) return { markdown: text };
  throw fail(`${label}返回无法解析`);
}

function wrapperKey(object, keys) {
  return keys.find((key) => key in object);
}

function entity(payload, keys, fields, depth = 0) {
  const current = Array.isArray(payload) ? payload[0] : payload;
  if (!isRecord(current)) return null;
  if (hasAny(current, fields)) return current;
  if (depth >= 4) return current;
  const key = wrapperKey(current, keys);
  return key ? entity(current[key], keys, fields, depth + 1) : current;
}

function listFromValue(value, depth) {
  if (Array.isArray(value)) return value;
  return isRecord(value) ? extractList(value, depth + 1) : [];
}

function extractList(payload, depth = 0) {
  if (Array.isArray(payload)) return payload;
  if (!isRecord(payload) || depth > 3) return [];
  for (const key of LIST_KEYS) {
    const nested = listFromValue(payload[key], depth);
    if (nested.length) return nested;
  }
  return [];
}

function oneLine(parts) {
  return parts
    .map(asText)
    .filter(Boolean)
    .join(' — ')
    .replace(/\s+/g, ' ')
    .slice(0, 800);
}

function articleHit(item) {
  if (!isRecord(item)) return null;
  const slug = asText(item.slug ?? item.articleSlug);
  if (!slug) return null;
  const title = asText(item.title ?? item.name) || slug;
  const excerpt = asText(item.excerpt ?? item.summary ?? item.description);
  return {
    ref: `${ADAPTER}@article=${encodeURIComponent(slug)}`,
    text: oneLine([`[文章] ${title}`, excerpt]),
  };
}

function apiHit(item) {
  if (!isRecord(item)) return null;
  const operation = asText(item.operationSlug ?? item.slug ?? item.operationId ?? item.operation);
  if (!operation) return null;
  const method = asText(item.method);
  const path = asText(item.path);
  const summary = asText(item.summary ?? item.description);
  const label = [method, path].filter(Boolean).join(' ') || asText(item.title) || operation;
  return {
    ref: `${ADAPTER}@api=${encodeURIComponent(operation)}`,
    text: oneLine([`[API] ${label}`, summary]),
  };
}

async function callSearch(ctx, source, query, limit, signal) {
  const result = await ctx.mcp.call(source, { query, limit }, { signal });
  const payload = readResult(result, '搜索');
  const mapHit = source === SRC.searchKb ? articleHit : apiHit;
  return extractList(payload).map(mapHit).filter(Boolean);
}

function mix(first, second, limit) {
  const output = [];
  const max = Math.max(first.length, second.length);
  for (let index = 0; index < max && output.length < limit; index += 1) {
    if (index < first.length) output.push(first[index]);
    if (index < second.length && output.length < limit) output.push(second[index]);
  }
  return output;
}

function clampLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 10;
  return Math.min(100, Math.max(1, Math.trunc(number)));
}

async function search(query, options, ctx) {
  const started = Date.now();
  try {
    const text = asText(query);
    if (text.length < 2) throw fail('查询至少需要 2 个字符');
    const limit = clampLimit(options?.recallLimit);
    const perSource = Math.max(1, Math.ceil(limit / 2));
    const settled = await Promise.allSettled([
      callSearch(ctx, SRC.searchKb, text, perSource, options?.signal),
      callSearch(ctx, SRC.searchApi, text, perSource, options?.signal),
    ]);
    const lists = settled.map((item) => (item.status === 'fulfilled' ? item.value : []));
    const results = mix(lists[0], lists[1], limit);
    const failed = settled.filter((item) => item.status === 'rejected');
    const allFailed = failed.length === settled.length;
    if (allFailed || (failed.length > 0 && results.length === 0)) throw failed[0].reason;
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: error?.message || String(error) },
    };
  }
}

function articleData(raw, slug) {
  if (!isRecord(raw) || !hasAny(raw, ARTICLE_FIELDS)) {
    throw fail('文章不存在', 'OBJECT_NOT_FOUND');
  }
  return { ...raw, slug: asText(raw.slug) || slug };
}

function operationData(raw, operation) {
  if (!isRecord(raw) || !hasAny(raw, API_FIELDS)) {
    throw fail('API 操作不存在', 'OBJECT_NOT_FOUND');
  }
  const data = { ...raw };
  if (!asText(data.operationId) && !asText(data.operationSlug) && !asText(data.slug)) {
    data.operation = operation;
  }
  return data;
}

async function resolveArticle(type, slug, ctx, signal) {
  const result = await ctx.mcp.call(SRC.getArticle, { slug }, { signal });
  const payload = readResult(result, '读取文章', true);
  const raw = entity(payload, ARTICLE_KEYS, ARTICLE_FIELDS);
  return { type, data: articleData(raw, slug) };
}

async function resolveApi(operation, ctx, signal) {
  const result = await ctx.mcp.call(SRC.getApiOperation, { operation }, { signal });
  const payload = readResult(result, '读取 API 操作', true);
  const raw = entity(payload, API_KEYS, API_FIELDS);
  return { type: 'api', data: operationData(raw, operation) };
}

function decodeToken(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw fail('地址编码无效', 'OBJECT_INVALID_REF');
  }
}

export async function resolve(address, { signal }, ctx) {
  const match = /^(article|release|api)=(.+)$/.exec(String(address));
  if (!match) throw fail('未知地址', 'OBJECT_INVALID_REF');
  const type = match[1];
  const value = decodeToken(match[2]).trim();
  if (!value) throw fail('地址不能为空', 'OBJECT_INVALID_REF');
  if (type === 'api') return resolveApi(value, ctx, signal);
  return resolveArticle(type, value, ctx, signal);
}

export const engine = {
  id: `gateway.search:${ADAPTER}`,
  group: 'gateway.search',
  name: ADAPTER,
  displayName: 'Multibase 知识库',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['connect a custom domain', 'API authentication', 'rate limits'],
    },
  ],
  runtime: { kind: 'search', search },
};
