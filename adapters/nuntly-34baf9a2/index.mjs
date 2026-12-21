const REF_RE = /^(email|api)=([A-Za-z0-9][A-Za-z0-9._~%-]{0,255})$/;
const AUTH_RE = /\b(401|403)\b|unauthori[sz]ed|forbidden|invalid[ _-]?(api[ _-]?)?key|api[ _-]?key|credential|oauth|token/i;
const NOT_FOUND_RE = /\b404\b|not[ _-]?found|does not exist/i;

function coded(message, code) {
  return Object.assign(new Error(message), { code });
}

function invalidRef() {
  return coded('地址应为 email=<id> 或 api=<id>', 'OBJECT_INVALID_REF');
}

function upstreamError(message) {
  const text = typeof message === 'string' && message.trim() ? message.trim() : '未知上游错误';
  if (AUTH_RE.test(text)) return coded('读取 Nuntly 需要有效凭据', 'OBJECT_AUTH_REQUIRED');
  if (NOT_FOUND_RE.test(text)) return coded('对象不存在', 'OBJECT_NOT_FOUND');
  return coded(`上游读取失败：${text.slice(0, 240)}`, 'OBJECT_UPSTREAM_ERROR');
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isTextBlock(block) {
  return block?.type === 'text' && typeof block.text === 'string';
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw coded('上游返回无法解析', 'OBJECT_UPSTREAM_ERROR');
  }
}

function payloadOf(result) {
  if (isRecord(result?.structuredContent)) return result.structuredContent;
  const block = Array.isArray(result?.content) ? result.content.find(isTextBlock) : undefined;
  if (!block) throw coded('上游返回为空', 'OBJECT_UPSTREAM_ERROR');
  const data = parseJson(block.text);
  if (!isRecord(data)) throw coded('上游返回格式异常', 'OBJECT_UPSTREAM_ERROR');
  return data;
}

function errorText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content.map(part => part?.text).filter(Boolean).join(' ');
  return [result?.message, text].filter(Boolean).join(' ').slice(0, 500);
}

async function readResource(tool, id, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(tool, { id });
  } catch (error) {
    throw upstreamError(error?.message);
  }
  if (result?.isError) throw upstreamError(errorText(result));
  return payloadOf(result);
}

export async function resolve(address, _context, ctx) {
  const match = REF_RE.exec(address);
  if (!match) throw invalidRef();
  const [, type, id] = match;
  const tool = type === 'email' ? 'retrieve-email' : 'retrieve-api-key';
  const data = await readResource(tool, id, ctx);
  return { type, data };
}
