const ADDRESS_RE = /^(api|review)=([A-Za-z0-9._~-]{1,128})$/;

const SOURCE_BY_TYPE = {
  api: 'repuso_monitoring_get_api',
  review: 'repuso_monitoring_get_review',
};

const AUTH_RE = /\b(401|403)\b|unauthori[sz]ed|forbidden|invalid api key|authentication/i;
const NOT_FOUND_RE = /\b404\b|not found|不存在/i;

function objectError(code, message) {
  return Object.assign(new Error(message), { code });
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isTextItem(item) {
  return item?.type === 'text' && typeof item.text === 'string';
}

function toUpstreamId(raw) {
  const numeric = /^[0-9]{1,15}$/.test(raw) ? Number(raw) : NaN;
  return Number.isSafeInteger(numeric) ? numeric : raw;
}

function classify(message) {
  const text = String(message ?? '');
  if (AUTH_RE.test(text)) {
    return ['OBJECT_AUTH_REQUIRED', '需要有效的 Repuso API 凭据'];
  }
  if (NOT_FOUND_RE.test(text)) {
    return ['OBJECT_NOT_FOUND', '上游未找到该对象'];
  }
  return ['OBJECT_UPSTREAM_ERROR', 'Repuso 上游返回错误'];
}

function toolMessage(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content.filter(isTextItem).map((item) => item.text).join('\n');
}

function fromToolError(result) {
  const [code, message] = classify(toolMessage(result));
  return objectError(code, message);
}

function fromThrown(error) {
  const [code, message] = classify(error?.message);
  return objectError(code, message);
}

async function invoke(source, id, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(source, { id });
  } catch (error) {
    throw fromThrown(error);
  }
  if (result?.isError) {
    throw fromToolError(result);
  }
  return result;
}

function parseText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content.filter(isTextItem).map((item) => item.text).join('\n').trim();
  if (!text) {
    return null;
  }
  try {
    return JSON.parse(text);
  } catch {
    throw objectError('OBJECT_INVALID_RESPONSE', '上游返回的文本不是有效 JSON');
  }
}

function parseResult(result) {
  const data = result?.structuredContent ?? parseText(result);
  if (!isRecord(data)) {
    throw objectError('OBJECT_INVALID_RESPONSE', '上游未返回对象类型的数据');
  }
  return data;
}

export async function resolve(address, options, ctx) {
  const match = ADDRESS_RE.exec(address);
  if (!match) {
    throw objectError('OBJECT_INVALID_REF', '地址格式应为 api=<id> 或 review=<id>');
  }
  const type = match[1];
  const id = toUpstreamId(match[2]);
  const result = await invoke(SOURCE_BY_TYPE[type], id, ctx);
  return { type, data: parseResult(result) };
}
