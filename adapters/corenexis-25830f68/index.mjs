const LIST_APIS = 'corenexis_25830f68_list_apis';
const EMAIL_VALIDATE = 'corenexis_25830f68_email_validate';
const ID_FIELDS = ['slug', 'id', 'api', 'key', 'path', 'endpoint', 'basePath', 'base_path'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function boom(message, code) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function decode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function parseText(text) {
  const trimmed = text.trim();
  if (trimmed === '') return '';
  try {
    return JSON.parse(trimmed);
  } catch {
    return trimmed;
  }
}

function payload(result) {
  if (result?.structuredContent !== undefined) return result.structuredContent;
  const parts = Array.isArray(result?.content) ? result.content : [];
  const texts = parts
    .filter(part => part?.type === 'text' && typeof part.text === 'string')
    .map(part => parseText(part.text));
  if (texts.length === 0) return null;
  return texts.length === 1 ? texts[0] : texts;
}

function errorMessage(result) {
  const data = payload(result);
  return typeof data === 'string' ? data : JSON.stringify(data ?? '');
}

async function call(ctx, source, args) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    boom(error?.message || '上游调用失败', 'UPSTREAM_ERROR');
  }
  if (result?.isError) {
    const message = errorMessage(result) || '上游返回错误';
    const auth = /(^|\D)(401|403)(\D|$)|unauthori[sz]ed|forbidden|api[\s_-]?key/i.test(message);
    boom(message, auth ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR');
  }
  const data = payload(result);
  if (data === null || data === undefined) boom('上游未返回数据', 'UPSTREAM_ERROR');
  return data;
}

function norm(value) {
  return String(value).toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function isObject(value) {
  return value !== null && typeof value === 'object';
}

function matches(value, raw, wanted) {
  if (typeof value !== 'string' && typeof value !== 'number') return false;
  const text = String(value);
  if (text.toLowerCase() === raw.toLowerCase()) return true;
  if (norm(text) === wanted) return true;
  return text.split(/[\/?#]/).some(segment => norm(segment) === wanted);
}

function isMapEntry(key, value, raw, wanted) {
  if (!key || ID_FIELDS.includes(key)) return false;
  if (!isObject(value) || Array.isArray(value)) return false;
  return matches(key, raw, wanted);
}

function isApiEntry(value, raw, wanted) {
  return ID_FIELDS.some(field => matches(value[field], raw, wanted));
}

function findApi(data, slug) {
  const raw = slug.toLowerCase();
  const wanted = norm(slug);
  if (!wanted) return null;
  const stack = [{ key: '', value: data }];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!isObject(node.value)) continue;
    if (Array.isArray(node.value)) {
      for (const item of node.value) stack.push({ key: '', value: item });
      continue;
    }
    if (isMapEntry(node.key, node.value, raw, wanted)) return node.value;
    if (isApiEntry(node.value, raw, wanted)) return node.value;
    for (const [key, value] of Object.entries(node.value)) stack.push({ key, value });
  }
  return null;
}

export async function resolve(address, _options, ctx) {
  const apiMatch = /^api=(.+)$/.exec(address);
  if (apiMatch) {
    const slug = decode(apiMatch[1]).trim();
    if (!/^[a-z0-9][a-z0-9._-]*$/i.test(slug)) boom('无效的 API 地址', 'OBJECT_INVALID_REF');
    const catalog = await call(ctx, LIST_APIS, {});
    const api = findApi(catalog, slug);
    if (!api) boom(`未找到 API: ${slug}`, 'OBJECT_NOT_FOUND');
    return { type: 'api', data: api };
  }

  const emailMatch = /^email=(.+)$/.exec(address);
  if (emailMatch) {
    const email = decode(emailMatch[1]).trim();
    if (!EMAIL_RE.test(email) || email.length > 254) boom('无效的邮箱地址', 'OBJECT_INVALID_REF');
    const data = await call(ctx, EMAIL_VALIDATE, { email });
    return { type: 'email', data };
  }

  boom('未知的 Corenexis 地址', 'OBJECT_INVALID_REF');
}
