const ADAPTER_ID = 'apple-app-store-podcast-reviews-cd0ef849';
const PREFIX = `${ADAPTER_ID}@`;

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function objectError(code, message) {
  return Object.assign(new Error(message), { code });
}

function invalidRef() {
  return objectError('OBJECT_INVALID_REF', '地址格式无效');
}

function notFound(message) {
  return objectError('OBJECT_NOT_FOUND', message || '未找到对应对象');
}

function toNumber(id) {
  const text = String(id);
  return /^\d+$/.test(text) && Number.isSafeInteger(Number(text)) ? Number(text) : text;
}

function extractText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter((part) => part && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function parsePayload(result) {
  if (result && result.structuredContent != null) return result.structuredContent;
  const text = extractText(result);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function mapThrownError(error) {
  const message = error && error.message ? error.message : String(error);
  if (/(401|403|unauthor|forbidden|authorization|authentication|token)/i.test(message)) {
    return objectError('OBJECT_AUTH_REQUIRED', `需要有效的 Apify 凭据：${message}`);
  }
  return new Error(`上游调用失败：${message}`);
}

function upstreamError(result) {
  const message = extractText(result) || '上游返回错误';
  if (/(401|403|unauthor|forbidden|authorization|authentication|invalid token|missing token)/i.test(message)) {
    return objectError('OBJECT_AUTH_REQUIRED', `需要有效的 Apify 凭据：${message}`);
  }
  if (/(not found|404|no review|不存在|找不到)/i.test(message)) {
    return objectError('OBJECT_NOT_FOUND', `未找到对象：${message}`);
  }
  return new Error(`上游调用失败：${message}`);
}

async function callTool(source, args, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    throw mapThrownError(error);
  }
  if (!result) throw new Error('上游无响应');
  if (result.isError) throw upstreamError(result);
  const payload = parsePayload(result);
  if (payload == null) throw new Error('上游返回空响应');
  return payload;
}

const WRAP_KEYS = ['data', 'result', 'item', 'record', 'details', 'app', 'appInfo', 'app_info', 'store', 'podcast', 'show', 'podcastInfo', 'podcast_info', 'attributes'];

function unwrapRecord(value, depth = 0) {
  if (Array.isArray(value)) return value.length ? unwrapRecord(value[0], depth + 1) : null;
  if (!isObject(value)) return null;
  if (depth >= 5) return value;
  for (const key of WRAP_KEYS) {
    const child = value[key];
    if (isObject(child)) return unwrapRecord(child, depth + 1);
  }
  return value;
}

const LIST_KEYS = ['reviews', 'items', 'entries', 'results', 'records', 'list', 'data'];

function findReviewList(value, depth = 0) {
  if (Array.isArray(value)) return value;
  if (!isObject(value) || depth >= 5) return null;
  for (const key of LIST_KEYS) {
    const child = value[key];
    if (Array.isArray(child)) return child;
    if (isObject(child)) {
      const nested = findReviewList(child, depth + 1);
      if (nested) return nested;
    }
  }
  return null;
}

function readScalar(value) {
  if (value == null) return null;
  if (typeof value === 'object') {
    if (value.label != null) return String(value.label).trim() || null;
    if (value.value != null) return String(value.value).trim() || null;
    return null;
  }
  return String(value).trim() || null;
}

const REVIEW_ID_KEYS = ['id', 'reviewId', 'review_id', 'reviewID', 'review_id_str', 'uuid'];

function reviewIdOf(item) {
  if (!isObject(item)) return null;
  for (const key of REVIEW_ID_KEYS) {
    const id = readScalar(item[key]);
    if (id) return id;
  }
  return null;
}

function appArgs(id) {
  const numeric = toNumber(id);
  return { appId: numeric, app_id: numeric, id: numeric, storeId: numeric, store_id: numeric };
}

function podcastArgs(id) {
  const numeric = toNumber(id);
  return { podcastId: numeric, podcast_id: numeric, id: numeric, showId: numeric, show_id: numeric };
}

async function resolveStore(id, ctx) {
  const payload = await callTool('app_details', appArgs(id), ctx);
  const app = unwrapRecord(payload);
  if (!isObject(app)) throw notFound('未找到该 App Store 应用');
  return { type: 'store', data: app };
}

async function resolvePodcast(id, ctx) {
  const payload = await callTool('podcast_details', podcastArgs(id), ctx);
  const podcast = unwrapRecord(payload);
  if (!isObject(podcast)) throw notFound('未找到该播客节目');
  return { type: 'podcast', data: podcast };
}

async function resolveReview(kind, parentId, reviewId, ctx) {
  const isPodcast = kind === 'podcast';
  const source = isPodcast ? 'podcast_reviews' : 'app_reviews';
  const baseArgs = isPodcast ? podcastArgs(parentId) : appArgs(parentId);
  const payload = await callTool(source, Object.assign({}, baseArgs, { limit: 50 }), ctx);
  const reviews = findReviewList(payload);
  if (!reviews || !reviews.length) throw notFound('暂无评论');
  const target = String(reviewId);
  const match = reviews.find((item) => reviewIdOf(item) === target);
  if (!match) throw notFound('未在评论列表中找到该评论');
  return { type: 'review', data: match };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string' || !address) throw invalidRef();
  const ref = address.startsWith(PREFIX) ? address.slice(PREFIX.length) : address;

  const store = /^store=([A-Za-z0-9_.-]+)$/.exec(ref);
  if (store) return resolveStore(store[1], ctx);

  const podcast = /^podcast=([A-Za-z0-9_.-]+)$/.exec(ref);
  if (podcast) return resolvePodcast(podcast[1], ctx);

  const podcastReview = /^review=podcast:([A-Za-z0-9_.-]+):([A-Za-z0-9_.-]+)$/.exec(ref);
  if (podcastReview) return resolveReview('podcast', podcastReview[1], podcastReview[2], ctx);

  const appReview = /^review=([A-Za-z0-9_.-]+):([A-Za-z0-9_.-]+)$/.exec(ref);
  if (appReview) return resolveReview('app', appReview[1], appReview[2], ctx);

  throw invalidRef();
}
