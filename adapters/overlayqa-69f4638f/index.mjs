const ISSUE_REF = /^issue=([A-Za-z0-9][A-Za-z0-9_-]{0,99})$/;
const REVIEW_REF = /^review=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function textOf(response) {
  const content = Array.isArray(response?.content) ? response.content : [];
  return content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function upstreamError(response) {
  const text = textOf(response) || '上游读取失败';
  const lower = text.toLowerCase();
  if (/(401|unauthori[sz]ed|not authenticated|auth(?:entication)? required|sign[ -]?in|login|invalid token|expired token)/.test(lower)) {
    return Object.assign(new Error(text), { code: 'OBJECT_AUTH_REQUIRED' });
  }
  if (/(404|not[ -]?found|does not exist|unknown issue)/.test(lower)) {
    return Object.assign(new Error(text), { code: 'OBJECT_NOT_FOUND' });
  }
  return Object.assign(new Error(text), { code: 'UPSTREAM_ERROR' });
}

function readPayload(response) {
  if (response?.isError) throw upstreamError(response);
  if (isRecord(response?.structuredContent)) return response.structuredContent;
  const text = textOf(response);
  if (!text) throw new Error('上游未返回可解析的数据');
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('上游返回的不是 JSON 对象');
  }
  if (!isRecord(parsed)) throw new Error('上游返回的数据格式不符合预期');
  return parsed;
}

function unwrap(payload, key) {
  if (isRecord(payload[key])) return payload[key];
  if (isRecord(payload.data)) return payload.data;
  return payload;
}

async function resolveIssue(identifier, ctx) {
  const response = await ctx.mcp.call('get_issue', { issueId: identifier });
  return { type: 'issue', data: unwrap(readPayload(response), 'issue') };
}

async function resolveReview(jobId, ctx) {
  const response = await ctx.mcp.call('get_review_result', { jobId });
  return { type: 'review', data: unwrap(readPayload(response), 'review') };
}

export async function resolve(address, _options, ctx) {
  const issue = ISSUE_REF.exec(address);
  if (issue) return resolveIssue(issue[1], ctx);
  const review = REVIEW_REF.exec(address);
  if (review) return resolveReview(review[1], ctx);
  throw Object.assign(new Error('未知地址'), { code: 'OBJECT_INVALID_REF' });
}
