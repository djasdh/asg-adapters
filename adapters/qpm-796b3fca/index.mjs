const ADAPTER_ID = 'qpm-796b3fca';
const REF_PATTERN = /^(company|project|task|workspace)=(.+)$/;
const ID_FIELDS = ['id', 'key', 'identifier', 'slug', 'name', 'title'];

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

function normalize(value) {
  if (value === undefined || value === null) return null;
  const text = String(value).trim().toLowerCase();
  return text === '' ? null : text;
}

function isAuthMessage(message) {
  return /unauthor|forbidden|401|403|oauth|login|sign.?in|token/i.test(message || '');
}

function errorMessage(response) {
  const parts = [];
  if (Array.isArray(response?.content)) {
    for (const block of response.content) {
      if (block && typeof block.text === 'string') parts.push(block.text);
    }
  }
  if (response?.error?.message) parts.push(String(response.error.message));
  return parts.join(' ').trim() || '上游未说明错误原因';
}

function parsePayload(response) {
  if (response.structuredContent !== undefined && response.structuredContent !== null) {
    return response.structuredContent;
  }
  const text = Array.isArray(response.content)
    ? response.content.filter((b) => b?.type === 'text').map((b) => b.text).join('')
    : '';
  if (!text) throw fail('上游未返回可解析的数据');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游返回了非 JSON 内容，无法作为对象读取');
  }
}

async function callTool(ctx, tool, args) {
  const response = await ctx.mcp.call(tool, args);
  if (!response || response.isError) {
    const message = errorMessage(response);
    if (isAuthMessage(message)) {
      throw fail(`QPM 鉴权失败或权限不足：${message}`, 'OBJECT_AUTH_REQUIRED');
    }
    const error = fail(`上游工具 ${tool} 调用失败：${message}`);
    error.retryable = true;
    throw error;
  }
  return parsePayload(response);
}

async function callResolveEntity(ctx, value) {
  const variants = [
    { key: value },
    { query: value },
    { ref: value },
    { identifier: value }
  ];
  let lastError = null;
  for (const args of variants) {
    try {
      return await callTool(ctx, 'resolve_entity', args);
    } catch (error) {
      if (error.code === 'OBJECT_AUTH_REQUIRED' || !error.retryable) throw error;
      lastError = error;
    }
  }
  throw lastError || fail('resolve_entity 调用失败');
}

function listFromPayload(payload) {
  if (Array.isArray(payload)) return payload;
  const object = asObject(payload);
  if (!object) return [];
  for (const key of ['organizations', 'items', 'data', 'results']) {
    if (Array.isArray(object[key])) return object[key];
  }
  return [];
}

function findExact(candidates, value) {
  const needle = normalize(value);
  const hits = candidates.filter((item) => {
    const object = asObject(item);
    return object && ID_FIELDS.some((field) => normalize(object[field]) === needle);
  });
  if (hits.length === 1) return hits[0];
  if (hits.length > 1) throw fail(`“${value}”匹配到多个对象，请使用更精确的标识`);
  throw fail(`未找到与“${value}”精确匹配的对象`, 'OBJECT_NOT_FOUND');
}

function extractEntity(payload, value) {
  if (Array.isArray(payload)) return findExact(payload, value);
  const object = asObject(payload);
  if (!object) throw fail('上游响应不是对象');
  for (const key of ['entity', 'result', 'item', 'data']) {
    const valueAtKey = object[key];
    if (Array.isArray(valueAtKey)) return findExact(valueAtKey, value);
    if (asObject(valueAtKey)) return valueAtKey;
  }
  return object;
}

function identityOf(entity) {
  const object = asObject(entity);
  if (!object) return null;
  for (const field of ['id', 'key', 'identifier', 'slug', 'name']) {
    const value = object[field];
    if (value !== undefined && value !== null && String(value).trim() !== '') return String(value);
  }
  return null;
}

function makeResult(type, entity) {
  const identity = identityOf(entity);
  if (!identity) throw fail('上游对象缺少可用于引用的标识');
  const ref = `${ADAPTER_ID}@${type}=${encodeURIComponent(identity)}`;
  return { type, data: entity, links: {} , ref };
}

async function resolveOrganization(type, value, ctx) {
  const payload = await callTool(ctx, 'organizations_list', {});
  const organizations = listFromPayload(payload);
  return makeResult(type, findExact(organizations, value));
}

async function resolveViaEntity(type, value, ctx) {
  const payload = await callResolveEntity(ctx, value);
  return makeResult(type, extractEntity(payload, value));
}

export async function resolve(address, _options, ctx) {
  const match = REF_PATTERN.exec(String(address || ''));
  if (!match) throw fail('未知地址格式', 'OBJECT_INVALID_REF');
  const type = match[1];
  let value;
  try {
    value = decodeURIComponent(match[2]);
  } catch {
    throw fail('地址编码无效', 'OBJECT_INVALID_REF');
  }
  if (type === 'company' || type === 'workspace') {
    return resolveOrganization(type, value, ctx);
  }
  return resolveViaEntity(type, value, ctx);
}
