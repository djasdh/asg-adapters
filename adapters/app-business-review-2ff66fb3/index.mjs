const ADAPTER_ID = 'app-business-review-2ff66fb3';

const OBJECTS = Object.freeze({
  review: Object.freeze({ tool: 'get_review' }),
  inventory: Object.freeze({ tool: 'get_inventory' }),
  user: Object.freeze({ tool: 'get_user' })
});

function objectError(code, message, cause) {
  const error = new Error(message);
  error.code = code;
  if (cause) error.cause = cause;
  return error;
}

function invalidRef() {
  return objectError('OBJECT_INVALID_REF', `无效地址，应使用 ${ADAPTER_ID}@<type>=<id>`);
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasMcpCall(ctx) {
  return Boolean(ctx && ctx.mcp && typeof ctx.mcp.call === 'function');
}

function isTextPart(part) {
  if (!part) return false;
  if (part.type !== 'text') return false;
  return typeof part.text === 'string';
}

function textOf(result) {
  if (!isRecord(result)) return '';
  const parts = Array.isArray(result.content) ? result.content : [];
  return parts
    .filter(isTextPart)
    .map((part) => part.text)
    .join('\n');
}

function upstreamFailure(detail) {
  const message = detail.replace(/\s+/g, ' ').trim().slice(0, 300) || '上游返回错误';
  if (/auth|unauthori[sz]ed|forbidden|login|credential|401|403/i.test(message)) {
    return objectError('OBJECT_AUTH_REQUIRED', `上游需要认证：${message}`);
  }
  if (/not[\s_-]*found|no such|unknown id|404/i.test(message)) {
    return objectError('OBJECT_NOT_FOUND', `对象不存在：${message}`);
  }
  return objectError('OBJECT_UPSTREAM_ERROR', `上游读取失败：${message}`);
}

function extractData(result) {
  if (isRecord(result.structuredContent)) return result.structuredContent;

  const text = textOf(result);
  if (!text.trim()) {
    throw objectError('OBJECT_UPSTREAM_ERROR', '上游未返回可解析的数据');
  }

  try {
    const parsed = JSON.parse(text);
    if (isRecord(parsed)) return parsed;
  } catch {
    return { content: text };
  }

  return { content: text };
}

async function readObject(ctx, tool, id) {
  if (!hasMcpCall(ctx)) {
    throw objectError('OBJECT_UPSTREAM_UNAVAILABLE', 'MCP 调用能力不可用');
  }

  let result;
  try {
    result = await ctx.mcp.call(tool, { id });
  } catch (cause) {
    throw objectError('OBJECT_UPSTREAM_ERROR', '上游 MCP 调用失败', cause);
  }

  if (!isRecord(result)) {
    throw objectError('OBJECT_UPSTREAM_ERROR', '上游返回空结果');
  }
  if (result.isError) {
    throw upstreamFailure(textOf(result));
  }

  return extractData(result);
}

function parseAddress(address) {
  if (typeof address !== 'string') throw invalidRef();

  const match = /^([a-z]+)=(.+)$/.exec(address);
  if (!match) throw invalidRef();

  const type = match[1];
  const id = match[2];

  if (!Object.prototype.hasOwnProperty.call(OBJECTS, type)) throw invalidRef();
  if (!/^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,255}$/.test(id)) throw invalidRef();

  return { type, id };
}

export async function resolve(address, options, ctx) {
  const { type, id } = parseAddress(address);
  const data = await readObject(ctx, OBJECTS[type].tool, id);
  return { type, data };
}
