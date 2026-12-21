const ADAPTER_ID = 'reviewinc-4d80a083';
const SOURCE_LOCATIONS = 'reviewinc_4d80a083_get_locations';
const SOURCE_REVIEWS = 'reviewinc_4d80a083_get_reviews';
const LOCATION_KEYS = ['locations', 'items', 'data', 'results'];
const REVIEW_KEYS = ['reviews', 'items', 'data', 'results'];
const ID_KEYS = ['id', 'reviewId', 'review_id', 'locationId', 'location_id', 'uuid', '_id'];

function fail(message, code) {
  throw Object.assign(new Error(message), code ? { code } : {});
}

function textOf(result) {
  const content = result?.content;
  if (!Array.isArray(content)) return '';
  const part = content.find((item) => item?.type === 'text');
  return typeof part?.text === 'string' ? part.text : '';
}

function upstreamFailure(result) {
  const message = textOf(result).trim() || '上游工具报错';
  const authProblem = /auth|oauth|login|sign.?in|unauthor|forbidden|token|401|403/i.test(message);
  if (authProblem) fail('ReviewInc 需要登录授权（OAuth）后才能读取', 'OBJECT_AUTH_REQUIRED');
  fail(`ReviewInc 读取失败：${message}`, 'UPSTREAM_ERROR');
}

function payloadOf(result) {
  if (!result) fail('上游返回为空', 'UPSTREAM_ERROR');
  if (result.isError) upstreamFailure(result);
  if (result.structuredContent != null) return result.structuredContent;
  const text = textOf(result).trim();
  if (!text) fail('上游没有返回内容', 'UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    fail('上游返回内容不是合法 JSON', 'UPSTREAM_ERROR');
  }
}

function firstArray(value, keys) {
  if (!value || typeof value !== 'object') return null;
  for (const key of keys) {
    if (Array.isArray(value[key])) return value[key];
  }
  return null;
}

function listOf(payload, keys) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return null;
  const direct = firstArray(payload, keys);
  if (direct) return direct;
  return firstArray(payload.data, keys) || firstArray(payload.result, keys) || firstArray(payload.response, keys);
}

function scalarId(value) {
  if (typeof value === 'string' && value !== '') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

function idOf(record) {
  if (!record || typeof record !== 'object') return null;
  for (const key of ID_KEYS) {
    const id = scalarId(record[key]);
    if (id) return id;
  }
  return null;
}

async function fetchList(ctx, source, keys) {
  const result = await ctx.mcp.call(source, {});
  const items = listOf(payloadOf(result), keys);
  if (!items) fail(`${source} 响应中没有可识别的列表`, 'UPSTREAM_ERROR');
  return items;
}

function findRecord(items, id, label) {
  const record = items.find((item) => idOf(item) === id);
  if (!record) fail(`${label}不存在：${id}`, 'OBJECT_NOT_FOUND');
  return record;
}

function parseAddress(address) {
  const match = /^(location|review)=([A-Za-z0-9][A-Za-z0-9._~:-]*)$/.exec(String(address ?? ''));
  if (!match) fail('未知地址', 'OBJECT_INVALID_REF');
  return { type: match[1], id: match[2] };
}

export async function resolve(address, _options, ctx) {
  const { type, id } = parseAddress(address);
  if (type === 'location') {
    const items = await fetchList(ctx, SOURCE_LOCATIONS, LOCATION_KEYS);
    return { type, data: findRecord(items, id, '地点') };
  }
  const items = await fetchList(ctx, SOURCE_REVIEWS, REVIEW_KEYS);
  return { type, data: findRecord(items, id, '评价') };
}

function tokensOf(query) {
  return String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
}

function searchableText(record) {
  return JSON.stringify(record).toLowerCase();
}

function matches(doc, tokens) {
  const haystack = searchableText(doc.data);
  return tokens.every((token) => haystack.includes(token));
}

function docsFrom(items, type) {
  return items
    .map((data) => ({ type, id: idOf(data), data }))
    .filter((doc) => doc.id);
}

async function collectDocuments(ctx) {
  const [locations, reviews] = await Promise.all([
    fetchList(ctx, SOURCE_LOCATIONS, LOCATION_KEYS),
    fetchList(ctx, SOURCE_REVIEWS, REVIEW_KEYS),
  ]);
  return [...docsFrom(locations, 'location'), ...docsFrom(reviews, 'review')];
}

function limitOf(value) {
  const number = Number(value);
  if (Number.isFinite(number) && number > 0) return Math.min(Math.floor(number), 50);
  return 10;
}

function oneLine(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text.replace(/\s+/g, ' ').trim().slice(0, 500);
}

function labelOf(type) {
  return type === 'location' ? '地点' : '评价';
}

function resultOf(doc) {
  return {
    ref: `${ADAPTER_ID}@${doc.type}=${doc.id}`,
    text: oneLine(`${labelOf(doc.type)} ${doc.id}：${JSON.stringify(doc.data)}`),
  };
}

function searchError(error) {
  const kind = error?.code === 'OBJECT_AUTH_REQUIRED' ? 'auth' : 'api';
  const message = error?.message || '搜索失败';
  return { kind, message };
}

async function search(query, options, ctx) {
  const started = Date.now();
  try {
    const tokens = tokensOf(query);
    if (!tokens.length) {
      return { ok: true, latencyMs: Date.now() - started, results: [] };
    }
    const docs = await collectDocuments(ctx);
    const hits = docs.filter((doc) => matches(doc, tokens)).slice(0, limitOf(options?.recallLimit));
    return { ok: true, latencyMs: Date.now() - started, results: hits.map(resultOf) };
  } catch (error) {
    return { ok: false, latencyMs: Date.now() - started, error: searchError(error) };
  }
}

export const engine = {
  id: 'gateway.search:reviewinc-4d80a083',
  group: 'gateway.search',
  name: 'reviewinc',
  displayName: 'ReviewInc 地点与评价',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Main Street', 'late delivery'],
    },
  ],
  runtime: { kind: 'search', search },
};
