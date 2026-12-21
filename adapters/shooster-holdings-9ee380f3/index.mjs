const ADAPTER_ID = 'shooster-holdings-9ee380f3';
const UPSTREAM_TOOL = 'list_portfolio';
const PORTFOLIO_REF = /^portfolio=(current|previous)$/;

function fail(message, code, cause) {
  const error = new Error(message);
  if (code) error.code = code;
  if (cause) error.cause = cause;
  return error;
}

function extractText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const parts = content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text);
  return parts.join('\n').trim();
}

function decodeText(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function upstreamErrorCode(message) {
  if (/401|403|unauthori[sz]ed|forbidden|auth/i.test(message)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/404|not found/i.test(message)) {
    return 'OBJECT_NOT_FOUND';
  }
  return 'UPSTREAM_ERROR';
}

function readPayload(result) {
  if (!result || typeof result !== 'object') {
    throw fail('上游响应为空', 'UPSTREAM_ERROR');
  }
  if (result.isError) {
    const message = extractText(result) || '上游返回错误';
    throw fail(`读取投资组合失败：${message}`, upstreamErrorCode(message));
  }
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const payload = decodeText(extractText(result));
  if (payload === null) {
    throw fail('上游未返回可解析内容', 'UPSTREAM_ERROR');
  }
  return payload;
}

export async function resolve(address, _options, ctx) {
  const match = PORTFOLIO_REF.exec(String(address));
  if (!match) {
    throw fail('未知地址，应为 portfolio=current 或 portfolio=previous', 'OBJECT_INVALID_REF');
  }
  const status = match[1];
  let response;
  try {
    response = await ctx.mcp.call(UPSTREAM_TOOL, { status });
  } catch (error) {
    throw fail(`调用上游失败：${error.message}`, 'UPSTREAM_ERROR', error);
  }
  const payload = readPayload(response);
  return {
    type: 'portfolio',
    data: {
      status,
      content: payload
    }
  };
}
