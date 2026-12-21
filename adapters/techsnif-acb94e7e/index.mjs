const ADAPTER_ID = 'techsnif-acb94e7e';
const SEARCH_SOURCE = 'techsnif_search_news';
const REF_PATTERN = /^(article|event|news|trend)=([^\s@]{1,500})$/;

const SOURCE_BY_TYPE = Object.freeze({
  article: 'techsnif_get_article',
  event: 'techsnif_get_events',
  news: 'techsnif_get_news',
  trend: 'techsnif_get_trends',
});

const ID_KEYS = [
  'id',
  '_id',
  'uuid',
  'slug',
  'articleId',
  'newsId',
  'storyId',
  'eventId',
  'trendId',
];

const WRAPPER_KEYS = ['item', 'result', 'data'];
const LIST_KEYS = ['results', 'items', 'news', 'stories', 'articles', 'clusters', 'data'];

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isContainer(value) {
  return Array.isArray(value) || isRecord(value);
}

function codedError(message, code = 'OBJECT_UPSTREAM') {
  const error = new Error(message);
  error.code = code;
  return error;
}

function upstreamFailure(message) {
  if (/\b(auth|authentication|authorization|unauthorized|forbidden|api[_ -]?key|token)\b|401|403/i.test(message)) {
    return codedError(message, 'OBJECT_AUTH_REQUIRED');
  }
  if (/(not found|no such|does not exist|404|不存在|未找到)/i.test(message)) {
    return codedError(message, 'OBJECT_NOT_FOUND');
  }
  return codedError(message, 'OBJECT_UPSTREAM');
}

function contentText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join('\n');
}

function unwrapResult(result) {
  if (isContainer(result?.structuredContent)) return result.structuredContent;
  const text = contentText(result);
  if (!text) throw codedError('上游返回空内容', 'OBJECT_UPSTREAM');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function callSource(ctx, source, args) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    throw upstreamFailure(String(error?.message || error || '上游调用失败'));
  }
  if (result?.isError) throw upstreamFailure(contentText(result) || '上游工具返回错误');
  return unwrapResult(result);
}

function itemId(item) {
  if (!isRecord(item)) return null;
  for (const key of ID_KEYS) {
    const value = item[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return null;
}

function matchItem(list, id) {
  const found = list.find((item) => itemId(item) === id);
  return found || undefined;
}

function locate(value, type, id) {
  if (Array.isArray(value)) return matchItem(value, id);
  if (!isRecord(value)) return undefined;
  if (itemId(value) !== null) return value;
  for (const key of [type, ...WRAPPER_KEYS]) {
    const child = value[key];
    if (!isContainer(child)) continue;
    const found = locate(child, type, id);
    if (found !== undefined) return found;
  }
  return value;
}

function readOne(payload, type, id) {
  const value = locate(payload, type, id);
  if (value === undefined) throw codedError('未找到指定对象', 'OBJECT_NOT_FOUND');
  if (!isRecord(value)) throw codedError('上游对象格式无效', 'OBJECT_UPSTREAM');
  return value;
}

function decodeAddressId(raw) {
  let id;
  try {
    id = decodeURIComponent(raw);
  } catch {
    throw codedError('对象地址编码无效', 'OBJECT_INVALID_REF');
  }
  if (!id || id.length > 400) throw codedError('对象地址无效', 'OBJECT_INVALID_REF');
  return id;
}

function idArg(id) {
  return /^\d{1,15}$/.test(id) ? Number(id) : id;
}

function wrapSingle(value) {
  if (itemId(value)) return [value];
  return [];
}

function listFrom(value, depth = 0) {
  if (Array.isArray(value)) return value;
  if (!isRecord(value)) return [];
  if (depth > 3) return [];
  for (const key of LIST_KEYS) {
    const child = value[key];
    if (!isContainer(child)) continue;
    const found = listFrom(child, depth + 1);
    if (found.length > 0) return found;
  }
  return wrapSingle(value);
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function singleLine(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

function toCandidate(item) {
  const id = itemId(item);
  if (!id) return null;
  const title =
    firstString(item.title, item.headline, item.name) ||
    firstString(item.summary, item.description) ||
    `TechSnif 新闻 ${id}`;
  const summary = firstString(item.summary, item.description, item.dek, item.snippet);
  const fullText = summary && summary !== title ? `${title} — ${summary}` : title;
  return {
    ref: `${ADAPTER_ID}@news=${encodeURIComponent(id)}`,
    text: singleLine(fullText).slice(0, 1000),
  };
}

function buildResults(items, limit) {
  const results = [];
  const seen = new Set();
  for (const item of items) {
    if (results.length >= limit) break;
    const candidate = toCandidate(item);
    if (!candidate || seen.has(candidate.ref)) continue;
    seen.add(candidate.ref);
    results.push(candidate);
  }
  return results;
}

function clampLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 10;
  return Math.min(Math.max(Math.trunc(number), 1), 50);
}

async function search(query, options, ctx) {
  const startedAt = Date.now();
  try {
    const text = singleLine(query ?? '');
    if (!text) throw new Error('搜索关键词不能为空');
    const limit = clampLimit(options?.recallLimit);
    const payload = await callSource(ctx, SEARCH_SOURCE, { query: text, limit });
    const results = buildResults(listFrom(payload), limit);
    return { ok: true, latencyMs: Date.now() - startedAt, results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: { kind: 'api', message: String(error?.message || error || '搜索失败') },
    };
  }
}

export const engine = {
  id: 'gateway.search:techsnif',
  group: 'gateway.search',
  name: 'techsnif',
  displayName: 'TechSnif 科技新闻',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['OpenAI latest release', 'AI chips', 'tech startup funding'],
    },
  ],
  runtime: { kind: 'search', search },
};

export async function resolve(address, _options, ctx) {
  const match = REF_PATTERN.exec(address);
  if (!match) throw codedError('未知地址', 'OBJECT_INVALID_REF');
  const type = match[1];
  const id = decodeAddressId(match[2]);
  const payload = await callSource(ctx, SOURCE_BY_TYPE[type], { id: idArg(id) });
  const data = readOne(payload, type, id);
  return { type, data };
}
