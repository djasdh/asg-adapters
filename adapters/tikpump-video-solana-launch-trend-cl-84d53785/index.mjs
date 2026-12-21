const TOOL_FEED_LIVE = 'tikpump_feed_live';

function invalidResponse(message) {
  return Object.assign(new Error(message), {code: 'OBJECT_INVALID_RESPONSE'});
}

function classify(message) {
  const text = String(message ?? '未知错误');
  if (/\b(401|402|403)\b|payment|unauthori[sz]ed|auth(?:entication)? required/i.test(text)) {
    return Object.assign(new Error(`上游需要认证或支付: ${text}`), {code: 'OBJECT_AUTH_REQUIRED'});
  }
  return Object.assign(new Error(`读取上游失败: ${text}`), {code: 'OBJECT_READ_FAILED'});
}

function errorText(result) {
  const first = result?.content?.[0]?.text;
  return typeof first === 'string' && first.trim() ? first : '工具返回 isError';
}

function parsePayload(result) {
  if (result?.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = result?.content?.[0]?.text;
  if (typeof text !== 'string' || !text.trim()) {
    throw invalidResponse('上游未返回可解析的 JSON 内容');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw invalidResponse('上游文本内容不是合法 JSON');
  }
}

export async function resolve(address, context, ctx) {
  if (!/^feed=live$/.test(address)) {
    throw Object.assign(new Error('未知地址，仅支持 feed=live'), {code: 'OBJECT_INVALID_REF'});
  }
  let result;
  try {
    result = await ctx.mcp.call(TOOL_FEED_LIVE, {});
  } catch (error) {
    throw classify(error?.message ?? error);
  }
  if (result?.isError) {
    throw classify(errorText(result));
  }
  const data = parsePayload(result);
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw invalidResponse('上游实时信息流响应不是对象');
  }
  return {type: 'feed', data};
}
