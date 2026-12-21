const ADAPTER = 'shout-about-us-e10be32b';
const AUTH_PATTERN = /(no api key|unauthori[sz]ed|invalid[^.]*key|missing[^.]*key|http\s*401|\b401\b)/i;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function messageOf(value) {
  if (!value) return '';
  if (typeof value === 'string') return value;
  if (typeof value.message === 'string') return value.message;
  try {
    return JSON.stringify(value);
  } catch {
    return '';
  }
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasId(value) {
  return (typeof value === 'string' && value.trim() !== '')
    || (typeof value === 'number' && Number.isFinite(value));
}

function isReviewLike(value) {
  return isObject(value) && (hasId(value.review_id) || hasId(value.id));
}

function upstreamFailure(error) {
  const text = messageOf(error);
  if (AUTH_PATTERN.test(text)) {
    return fail(`Shout About Us 需要有效 API 凭据：${text}`, 'OBJECT_AUTH_REQUIRED');
  }
  return fail(`上游调用失败：${text || '未知错误'}`);
}

function toolFailure(result) {
  const content = Array.isArray(result.content) ? result.content : [];
  const text = content
    .filter((part) => part && typeof part.text === 'string')
    .map((part) => part.text)
    .join(' ');
  const detail = text || messageOf(result.error) || '未知工具错误';
  if (AUTH_PATTERN.test(detail)) {
    return fail(`Shout About Us 凭据无效或缺失：${detail}`, 'OBJECT_AUTH_REQUIRED');
  }
  return fail(`上游工具返回错误：${detail}`);
}

function decodePayload(result) {
  if (isObject(result.structuredContent)) return result.structuredContent;
  const content = Array.isArray(result.content) ? result.content : [];
  const text = content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
  if (!text) throw fail('上游未返回可解析内容');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游返回了非 JSON 内容');
  }
}

async function callRead(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    throw upstreamFailure(error);
  }
  if (!result) throw fail('上游未返回结果');
  if (result.isError) throw toolFailure(result);
  return decodePayload(result);
}

function extractReview(payload) {
  const direct = payload?.review ?? payload?.data?.review ?? payload?.result?.review;
  if (isReviewLike(direct)) return direct;
  const candidates = [payload?.data, payload?.result, payload];
  return candidates.find(isReviewLike) ?? null;
}

function decodeSegment(value) {
  try {
    return decodeURIComponent(value).trim();
  } catch {
    throw fail('对象地址编码无效', 'OBJECT_INVALID_REF');
  }
}

function responseArrays(containers) {
  const arrays = [];
  for (const container of containers) {
    if (!isObject(container)) continue;
    for (const key of ['responses', 'replies', 'comments']) {
      if (Array.isArray(container[key])) arrays.push(container[key]);
    }
  }
  return arrays;
}

function responseMatches(item, responseId) {
  if (!isObject(item)) return false;
  return [item.response_id, item.id, item.comment_id, item.reply_id]
    .some((value) => hasId(value) && String(value) === String(responseId));
}

function findResponse(payload, review, responseId) {
  for (const items of responseArrays([payload, payload?.data, payload?.result, review])) {
    const found = items.find((item) => responseMatches(item, responseId));
    if (found) return found;
  }
  return null;
}

function reviewRef(reviewId) {
  return `${ADAPTER}@review=${encodeURIComponent(String(reviewId))}`;
}

async function resolveConnection(ctx) {
  const payload = await callRead(ctx, 'get_connection_info', {});
  const info = isObject(payload?.connection)
    ? payload.connection
    : isObject(payload?.data) ? payload.data : payload;
  if (!isObject(info) || Object.keys(info).length === 0) {
    throw fail('未读取到 API 连接信息', 'OBJECT_NOT_FOUND');
  }
  return { type: 'api', data: info };
}

async function resolveReview(address, ctx) {
  const reviewId = decodeSegment(address.slice('review='.length));
  if (!reviewId || /[\r\n]/.test(reviewId)) {
    throw fail('评价地址无效', 'OBJECT_INVALID_REF');
  }
  const payload = await callRead(ctx, 'get_review', { review_id: reviewId });
  const review = extractReview(payload);
  if (!review) throw fail('未找到指定评价', 'OBJECT_NOT_FOUND');
  return { type: 'review', data: review };
}

async function resolveComment(address, ctx) {
  const match = /^comment=([^/]+)\/([^/]+)$/.exec(address);
  if (!match) throw fail('回复地址格式应为 comment=<review_id>/<response_id>', 'OBJECT_INVALID_REF');
  const reviewId = decodeSegment(match[1]);
  const responseId = decodeSegment(match[2]);
  if (!reviewId || !responseId || /[\r\n]/.test(reviewId + responseId)) {
    throw fail('回复地址无效', 'OBJECT_INVALID_REF');
  }
  const payload = await callRead(ctx, 'get_review', { review_id: reviewId });
  const review = extractReview(payload);
  const response = findResponse(payload, review, responseId);
  if (!response) throw fail('未找到指定回复', 'OBJECT_NOT_FOUND');
  return {
    type: 'comment',
    data: response,
    links: {
      review: {
        ref: reviewRef(reviewId),
        text: '所属评价'
      }
    }
  };
}

export async function resolve(address, { signal, version }, ctx) {
  if (typeof address !== 'string') throw fail('对象地址无效', 'OBJECT_INVALID_REF');
  if (address === 'api=connection') return resolveConnection(ctx);
  if (address.startsWith('review=')) return resolveReview(address, ctx);
  if (address.startsWith('comment=')) return resolveComment(address, ctx);
  throw fail(`未知地址：${address}`, 'OBJECT_INVALID_REF');
}
