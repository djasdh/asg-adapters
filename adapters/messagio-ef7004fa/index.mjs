const REF_PATTERN = /^email=([A-Za-z0-9_-]+)$/;
const AUTH_PATTERN = /auth|unauthor|api[_ -]?key|credential|forbidden|configuration_invalid|network_disabled|member_unconfigured/i;

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function decodeComposition(token) {
  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(token, 'base64url').toString('utf8'));
  } catch {
    throw invalidRef('无法解析 email ref 中的 composition JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw invalidRef('composition 必须是 JSON 对象');
  }
  return parsed;
}

function resultText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content.find((item) => item?.type === 'text' && typeof item.text === 'string');
  return text ? text.text : '上游工具返回错误';
}

function upstreamError(message) {
  const code = AUTH_PATTERN.test(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UNAVAILABLE';
  return Object.assign(new Error(message), { code });
}

function parsePreview(result) {
  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object' && !Array.isArray(structured)) return structured;
  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content.find((item) => item?.type === 'text' && typeof item.text === 'string');
  if (!text) return null;
  try {
    const parsed = JSON.parse(text.text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function resolve(address, _options, ctx) {
  const match = REF_PATTERN.exec(address);
  if (!match) throw invalidRef('未知地址，应为 email=<base64url(composition JSON)>');
  const composition = decodeComposition(match[1]);
  let result;
  try {
    result = await ctx.mcp.call('messagio_preview_message', composition);
  } catch (error) {
    throw upstreamError(String(error?.message ?? error));
  }
  if (result?.isError) throw upstreamError(resultText(result));
  const data = parsePreview(result);
  if (!data) throw Object.assign(new Error('上游返回无法解析的预览结果'), { code: 'OBJECT_UNAVAILABLE' });
  return { type: 'email', data };
}
