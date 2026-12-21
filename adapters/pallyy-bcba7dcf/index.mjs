const SPEC = {
  post: { tool: 'pallyy_post', label: '帖子' },
  note: { tool: 'pallyy_note', label: '日历笔记' },
  review: { tool: 'pallyy_review', label: '审核记录' },
};

const REF = /^(post|note|review)=([A-Za-z0-9][A-Za-z0-9_-]{0,127})$/;

function adapterError(message, code, cause) {
  const error = cause === undefined ? new Error(message) : new Error(message, { cause });
  error.code = code;
  return error;
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseAddress(address) {
  const match = REF.exec(String(address ?? ''));
  if (!match) {
    throw adapterError('地址应为 post=<id>、note=<id> 或 review=<id>', 'OBJECT_INVALID_REF');
  }
  return { type: match[1], id: match[2] };
}

function readPayload(result) {
  const structured = result?.structuredContent;
  if (structured !== undefined && structured !== null) return structured;

  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();

  if (!text) throw adapterError('上游返回了空响应', 'OBJECT_UPSTREAM_ERROR');

  try {
    return JSON.parse(text);
  } catch (error) {
    throw adapterError('上游返回了非 JSON 响应', 'OBJECT_UPSTREAM_ERROR', error);
  }
}

function extractObject(data, type) {
  if (!isRecord(data)) return null;

  const keys = [type, `${type}s`, 'item', 'data', 'result'];
  const key = keys.find((candidate) => Object.hasOwn(data, candidate));
  if (key) return isRecord(data[key]) ? data[key] : null;

  const isEnvelope = ['ok', 'success', 'error', 'message'].some((name) => Object.hasOwn(data, name));
  return isEnvelope ? null : data;
}

function errorText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join(' ')
    .trim();
}

function classify(message, type) {
  const lower = String(message || '').toLowerCase();

  if (/unauthori[sz]ed|not.?authenticated|auth|login|sign.?in|oauth|token|forbidden|401|403/.test(lower)) {
    return adapterError('需要登录 Pallyy 并授权访问该对象', 'OBJECT_AUTH_REQUIRED');
  }
  if (/not.?found|does not exist|no such|missing|404/.test(lower)) {
    return adapterError(`${SPEC[type].label}不存在`, 'OBJECT_NOT_FOUND');
  }

  const detail = String(message || '').trim().slice(0, 240);
  return adapterError(`读取${SPEC[type].label}失败：${detail || '未知上游错误'}`, 'OBJECT_UPSTREAM_ERROR');
}

export async function resolve(address, options, ctx) {
  const { type, id } = parseAddress(address);

  let result;
  try {
    result = await ctx.mcp.call(SPEC[type].tool, { id });
  } catch (error) {
    throw classify(error?.message ?? error, type);
  }

  if (result?.isError) throw classify(errorText(result), type);

  const object = extractObject(readPayload(result), type);
  if (!object) {
    throw adapterError(`${SPEC[type].label}不存在或上游未返回对象`, 'OBJECT_NOT_FOUND');
  }

  return { type, data: object };
}
