const ID_RE = /^element=(.+)$/;
const KEY_FIELDS = ['id', 'elementId', 'element_id', 'slug', 'key', 'name'];
const LIST_FIELDS = ['elements', 'items', 'results', 'data', 'list'];

function err(message, code) {
  return Object.assign(new Error(message), { code });
}

function itemKey(item) {
  if (!item || typeof item !== 'object') return null;
  for (const field of KEY_FIELDS) {
    const value = item[field];
    if (typeof value === 'string' && value.trim() !== '') return value;
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return null;
}

function textOf(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  return parts
    .filter(part => part && part.type === 'text' && typeof part.text === 'string')
    .map(part => part.text)
    .join('\n');
}

function parsePayload(result) {
  if (!result) throw err('上游无响应', 'OBJECT_UNAVAILABLE');
  if (result.isError) {
    const detail = textOf(result) || '上游返回错误';
    const auth = /auth|unauthor|forbidden|401|403|token|login/i.test(detail);
    throw err(detail, auth ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UNAVAILABLE');
  }
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = textOf(result);
  if (!text) return result;
  try {
    return JSON.parse(text);
  } catch {
    throw err('上游响应不是 JSON', 'OBJECT_UNAVAILABLE');
  }
}

function findArray(value) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return null;
  for (const field of LIST_FIELDS) {
    if (field in value) {
      const found = findArray(value[field]);
      if (found) return found;
    }
  }
  return null;
}

async function loadElements(ctx, signal) {
  const result = signal
    ? await ctx.mcp.call('list_elements', {}, { signal })
    : await ctx.mcp.call('list_elements', {});
  const data = parsePayload(result);
  const items = findArray(data);
  if (!items) throw err('上游响应缺少元素列表', 'OBJECT_UNAVAILABLE');
  return items;
}

function parseRefId(address) {
  const match = ID_RE.exec(address);
  if (!match) throw err('未知地址，应为 element=<id>', 'OBJECT_INVALID_REF');
  let id;
  try {
    id = decodeURIComponent(match[1]);
  } catch {
    throw err('元素 ID 非法', 'OBJECT_INVALID_REF');
  }
  if (!id || /[\s\u0000-\u001f]/.test(id)) throw err('元素 ID 非法', 'OBJECT_INVALID_REF');
  return id;
}

export async function resolve(address, options, ctx) {
  const id = parseRefId(address);
  const elements = await loadElements(ctx, options?.signal);
  const hit = elements.find(item => itemKey(item) === id);
  if (!hit) throw err(`未找到元素 ${id}`, 'OBJECT_NOT_FOUND');
  return { type: 'element', data: hit };
}
