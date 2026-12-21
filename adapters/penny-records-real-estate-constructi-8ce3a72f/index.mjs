const TOOL_FLOOD_ZONE = 'penny_records_places_get_flood_zone';
const AUTH_PATTERN = /auth|api[\s_-]?key|401|403|unauthori[sz]ed|forbidden|token|oauth/i;

function withCode(message, code) {
  return Object.assign(new Error(message), { code });
}

function invalidRef() {
  return withCode('无效的 place 地址，格式应为 place=<完整街道地址>', 'OBJECT_INVALID_REF');
}

function authRequired() {
  return withCode('Penny Records 需要有效凭据：请配置 X-API-Key，或由支持 OAuth 的客户端完成登录', 'OBJECT_AUTH_REQUIRED');
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function extractText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join('\n')
    .trim();
}

function parseJsonContent(result) {
  const text = extractText(result);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw withCode('上游返回内容不是有效的 JSON', 'OBJECT_UPSTREAM_ERROR');
  }
}

function parseResult(result) {
  if (result?.isError) {
    const detail = extractText(result);
    if (AUTH_PATTERN.test(detail)) throw authRequired();
    throw withCode(`上游读取失败${detail ? `：${detail}` : ''}`, 'OBJECT_UPSTREAM_ERROR');
  }
  const data = result?.structuredContent ?? parseJsonContent(result);
  if (!isPlainObject(data)) {
    throw withCode('上游返回的不是有效的 JSON 对象', 'OBJECT_UPSTREAM_ERROR');
  }
  return data;
}

async function callFloodZone(address, ctx) {
  try {
    return await ctx.mcp.call(TOOL_FLOOD_ZONE, { address });
  } catch (error) {
    if (AUTH_PATTERN.test(String(error?.message ?? ''))) throw authRequired();
    throw error;
  }
}

export async function resolve(address, _options, ctx) {
  const raw = typeof address === 'string' ? address.trim() : '';
  const match = /^place=([\s\S]+)$/.exec(raw);
  const place = match ? match[1].trim() : '';
  if (!place) throw invalidRef();
  const result = await callFloodZone(place, ctx);
  const data = parseResult(result);
  return { type: 'place', data };
}
