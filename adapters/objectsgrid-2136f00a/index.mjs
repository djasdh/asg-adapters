const TOOL = 'objectsgrid_2136f00a_get_object';
const ADDRESS_PATTERN = /^(order|product|store)=([^\s@/?#]+)$/;

function fail(message, code) {
  throw Object.assign(new Error(message), code ? { code } : {});
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseAddress(address) {
  const match = ADDRESS_PATTERN.exec(address);
  if (!match) {
    fail('未知地址，应为 order=<id>、product=<id> 或 store=<id>', 'OBJECT_INVALID_REF');
  }
  return { type: match[1], id: match[2] };
}

function responseText(result) {
  const part = Array.isArray(result?.content)
    ? result.content.find((entry) => entry?.type === 'text')
    : null;
  return typeof part?.text === 'string' ? part.text : '';
}

function decodeResponse(result) {
  if (result?.structuredContent !== undefined && result?.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = responseText(result);
  if (!text) fail('上游未返回对象内容', 'OBJECT_INVALID_RESPONSE');
  try {
    return JSON.parse(text);
  } catch {
    fail('上游返回的对象内容不是有效 JSON', 'OBJECT_INVALID_RESPONSE');
  }
}

function unwrapObject(value) {
  if (!isRecord(value)) fail('上游返回的对象格式无效', 'OBJECT_INVALID_RESPONSE');
  if (value.id === undefined && isRecord(value.object)) return value.object;
  if (value.id === undefined && isRecord(value.data)) return value.data;
  return value;
}

function throwUpstreamError(result) {
  const detail = responseText(result) || JSON.stringify(result?.structuredContent ?? {});
  const lower = detail.toLowerCase();
  if (/unauthor|forbidden|api key|bearer|401|403/.test(lower)) {
    fail('读取 ObjectsGrid 对象需要有效的 API 密钥或相应权限', 'OBJECT_AUTH_REQUIRED');
  }
  if (/not.?found|no such|does not exist|404/.test(lower)) {
    fail('ObjectsGrid 对象不存在或无权读取', 'OBJECT_NOT_FOUND');
  }
  fail(`读取 ObjectsGrid 对象失败：${detail.slice(0, 300) || '上游未提供错误信息'}`, 'OBJECT_UPSTREAM_ERROR');
}

export async function resolve(address, _options, ctx) {
  const { type, id } = parseAddress(address);
  const result = await ctx.mcp.call(TOOL, { type, id });
  if (result?.isError) throwUpstreamError(result);
  const data = unwrapObject(decodeResponse(result));
  return { type, data };
}
