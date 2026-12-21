const ADAPTER_ID = 'cliplink-douyin-wechat-channels-mp4-efba90cd';
const QUOTA_KEY = 'quota=current';
const QUOTA_SOURCE = 'cliplink_get_quota_efba90cd';

function makeError(message, code) {
  return Object.assign(new Error(message), { code });
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseAddress(address) {
  if (typeof address !== 'string') {
    throw makeError('额度地址格式无效', 'OBJECT_INVALID_REF');
  }
  const prefix = `${ADAPTER_ID}@`;
  const local = address.startsWith(prefix) ? address.slice(prefix.length) : address;
  if (local !== QUOTA_KEY) {
    throw makeError('未知地址；当前仅支持 quota=current', 'OBJECT_INVALID_REF');
  }
}

function resultText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
    .trim();
}

function toolError(result) {
  const detail = resultText(result) || '上游 get_quota 返回错误';
  if (/unauthor|invalid api key|api key|401/i.test(detail)) {
    return makeError(detail, 'OBJECT_AUTH_REQUIRED');
  }
  return makeError(detail, 'UPSTREAM_ERROR');
}

function readQuota(result) {
  if (!result || typeof result !== 'object') {
    throw makeError('上游响应为空', 'UPSTREAM_BAD_RESPONSE');
  }
  if (result.structuredContent != null) {
    if (!isRecord(result.structuredContent)) {
      throw makeError('上游 structuredContent 不是对象', 'UPSTREAM_BAD_RESPONSE');
    }
    return result.structuredContent;
  }
  const text = resultText(result);
  if (!text) {
    throw makeError('上游未返回额度内容', 'UPSTREAM_BAD_RESPONSE');
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw makeError('上游返回的额度文本不是 JSON', 'UPSTREAM_BAD_RESPONSE');
  }
  if (!isRecord(parsed)) {
    throw makeError('上游额度数据不是对象', 'UPSTREAM_BAD_RESPONSE');
  }
  return parsed;
}

export async function resolve(address, _options, ctx) {
  parseAddress(address);
  let result;
  try {
    result = await ctx.mcp.call(QUOTA_SOURCE, {});
  } catch (cause) {
    throw makeError(`调用 ClipLink 失败：${cause?.message || cause}`, 'UPSTREAM_UNAVAILABLE');
  }
  if (result?.isError) throw toolError(result);
  return { type: 'quota', data: readQuota(result) };
}
