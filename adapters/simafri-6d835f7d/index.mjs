const EMAIL_RE = /^[^\s@]+@[^\s@]+$/;
const DOMAIN_RE = /^[^\s/]+$/;
const AUTH_RE = /(unauthori[sz]ed|forbidden|authentication|authorization|oauth|invalid[_ -]?token|expired[_ -]?token|access denied|\b401\b|\b403\b)/i;

function makeError(message, code, cause) {
  const error = new Error(message);
  error.code = code;
  if (cause !== undefined) error.cause = cause;
  return error;
}

function authRelated(text) {
  return AUTH_RE.test(text);
}

function resultText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function upstreamFailure(result) {
  const text = resultText(result);
  return makeError(
    text ? `Simafri 读取失败：${text.slice(0, 300)}` : 'Simafri 读取失败',
    authRelated(text) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR'
  );
}

function decodeText(text) {
  if (!text) throw makeError('Simafri 返回了空结果', 'OBJECT_UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    throw makeError('Simafri 返回了无法解析的内容', 'OBJECT_UPSTREAM_ERROR');
  }
}

function readPayload(result) {
  if (result?.isError) throw upstreamFailure(result);
  if (result?.structuredContent != null) return result.structuredContent;
  return decodeText(resultText(result));
}

async function callTool(ctx, name, args) {
  try {
    return await ctx.mcp.call(name, args);
  } catch (cause) {
    const text = cause?.message || String(cause);
    throw makeError(
      `Simafri 调用失败：${text}`,
      authRelated(text) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR',
      cause
    );
  }
}

function isRecord(value) {
  return value !== null && typeof value === 'object';
}

function sameString(value, needle) {
  return typeof value === 'string' && value.toLowerCase() === needle.toLowerCase();
}

function hasStringValue(record, needle) {
  if (!isRecord(record) || Array.isArray(record)) return false;
  return Object.values(record).some((value) => sameString(value, needle));
}

function findInArray(items, needle) {
  const primitive = items.find((item) => sameString(item, needle));
  if (primitive !== undefined) return { value: primitive };
  const direct = items.find((item) => hasStringValue(item, needle));
  if (direct !== undefined) return direct;
  for (const item of items) {
    const found = findEntry(item, needle);
    if (found !== null) return found;
  }
  return null;
}

function findInObject(record, needle) {
  if (hasStringValue(record, needle)) return record;
  for (const value of Object.values(record)) {
    const found = findEntry(value, needle);
    if (found !== null) return found;
  }
  return null;
}

function findEntry(node, needle) {
  if (Array.isArray(node)) return findInArray(node, needle);
  if (isRecord(node)) return findInObject(node, needle);
  return null;
}

function asObject(value) {
  if (isRecord(value) && !Array.isArray(value)) return value;
  return { value };
}

function validateKey(type, key) {
  if (type === 'user' && key.toLowerCase() !== 'me') {
    throw makeError('user 仅支持 user=me', 'OBJECT_INVALID_REF');
  }
  if (type === 'email' && !EMAIL_RE.test(key)) {
    throw makeError('邮箱地址格式无效', 'OBJECT_INVALID_REF');
  }
  if (type === 'domain' && !DOMAIN_RE.test(key)) {
    throw makeError('域名格式无效', 'OBJECT_INVALID_REF');
  }
  return key;
}

function parseAddress(address) {
  const match = /^(user|email|domain)=(.+)$/.exec(String(address ?? ''));
  if (!match) throw makeError('未知的 Simafri 地址', 'OBJECT_INVALID_REF');
  let key;
  try {
    key = decodeURIComponent(match[2]).trim();
  } catch {
    key = match[2].trim();
  }
  if (!key) throw makeError('Simafri 地址缺少标识', 'OBJECT_INVALID_REF');
  return { type: match[1], key: validateKey(match[1], key) };
}

async function resolveUser(ctx) {
  const result = await callTool(ctx, 'simafri_suite_account', {});
  return { type: 'user', data: asObject(readPayload(result)) };
}

async function resolveSuiteEntry(type, key, ctx) {
  const result = await callTool(ctx, 'simafri_suite_domains', {});
  const entry = findEntry(readPayload(result), key);
  if (entry === null || entry === undefined) {
    throw makeError(`未找到 ${type}：${key}`, 'OBJECT_NOT_FOUND');
  }
  return { type, data: asObject(entry) };
}

export async function resolve(address, _options, ctx) {
  const ref = parseAddress(address);
  if (ref.type === 'user') return resolveUser(ctx);
  return resolveSuiteEntry(ref.type, ref.key, ctx);
}
