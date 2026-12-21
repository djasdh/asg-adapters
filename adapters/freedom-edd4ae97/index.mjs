const TOOL_BY_TYPE = {
  deployment: 'deployment',
  poll: 'poll',
};

const REF_PATTERN = /^(deployment|poll)=(.+)$/;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function contentText(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  return parts
    .filter(part => part && part.type === 'text' && typeof part.text === 'string')
    .map(part => part.text)
    .join('\n')
    .trim();
}

function mapUpstreamError(text) {
  const message = text || '上游工具调用失败';
  if (/unauth|forbidden|auth required|401|403/i.test(message)) {
    return fail(message, 'OBJECT_AUTH_REQUIRED');
  }
  if (/not.?found|404|no such/i.test(message)) {
    return fail(message, 'OBJECT_NOT_FOUND');
  }
  return fail(message);
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游返回内容不是合法 JSON');
  }
}

function extractData(result) {
  if (!result) throw fail('上游无响应');
  if (result.isError) throw mapUpstreamError(contentText(result));

  const structured = result.structuredContent;
  if (structured !== undefined && structured !== null) return structured;

  const text = contentText(result);
  if (!text) throw fail('上游返回空内容');
  return parseJson(text);
}

export async function resolve(address, _options, ctx) {
  const match = REF_PATTERN.exec(address);
  if (!match) throw fail('未知地址', 'OBJECT_INVALID_REF');

  const type = match[1];
  const id = match[2].trim();
  if (!id) throw fail('地址缺少对象标识', 'OBJECT_INVALID_REF');

  const result = await ctx.mcp.call(TOOL_BY_TYPE[type], { id });
  const data = extractData(result);

  if (data == null) throw fail('未找到对应对象', 'OBJECT_NOT_FOUND');
  if (typeof data !== 'object' || Array.isArray(data)) {
    throw fail('上游返回的数据不是对象');
  }

  return { type, data };
}
