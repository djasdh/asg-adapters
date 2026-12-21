const GET_SPECS = {
  form: { tool: 'get_form', keys: ['formId', 'id'] },
  order: { tool: 'get_order', keys: ['orderId', 'id'] },
};

const WRAPPERS = new Set(['data', 'result', 'payload', 'response', 'extensions', 'meta']);
const CURSOR_KEYS = ['nextCursor', 'next_cursor', 'endCursor', 'end_cursor'];
const PAGE_CONTAINERS = ['data', 'result', 'pageInfo', 'pagination', 'meta', 'products', 'items'];
const PRODUCT_ID_KEYS = ['id', 'productId', 'product_id', '_id'];
const MAX_PRODUCT_PAGES = 20;
const AUTH_RE = /unauthori[sz]ed|forbidden|authentication|token.*(invalid|expired|missing)|invalid.*token/i;
const NOT_FOUND_RE = /not found|does not exist|no such/i;
const PARAM_RE = /required|missing|unrecognized|not defined|unknown (argument|field|parameter)|validation|invalid (input|argument|param)|expected /i;

export async function resolve(address, context, ctx) {
  const { type, workspace, id } = parseRef(address);
  const signal = context?.signal;
  const data = type === 'product'
    ? await resolveProduct(ctx, workspace, id, signal)
    : await resolveFormOrOrder(ctx, type, workspace, id, signal);
  return { type, data };
}

function parseRef(address) {
  const match = /^(form|order|product)=(.+)\/([^/\s]+)$/.exec(String(address ?? ''));
  if (!match) throw invalidRef();
  const workspace = match[2].replace(/^\/+|\/+$/g, '');
  if (!workspace || /\s/.test(workspace)) throw invalidRef();
  return { type: match[1], workspace, id: match[3] };
}

function invalidRef() {
  return Object.assign(
    new Error('地址格式应为 form|order|product=<orgSlug>/<workspaceSlug>/<id>'),
    { code: 'OBJECT_INVALID_REF' },
  );
}

function notFound(type, id) {
  return Object.assign(new Error(`未找到 ${type}: ${id}`), { code: 'OBJECT_NOT_FOUND' });
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseIfString(value) {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function wrappedValue(node) {
  const keys = Object.keys(node);
  if (keys.length === 1 && WRAPPERS.has(keys[0])) return node[keys[0]];
  const onlyWrappers = keys.length > 0 && keys.every((key) => WRAPPERS.has(key));
  if (onlyWrappers && node.data !== undefined) return node.data;
  return undefined;
}

function unwrapEnvelope(value, depth = 0) {
  const parsed = parseIfString(value);
  if (!isObject(parsed) || depth > 4) return parsed;
  const inner = wrappedValue(parsed);
  return inner === undefined ? parsed : unwrapEnvelope(inner, depth + 1);
}

function textParts(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text);
}

function resultText(result) {
  const text = textParts(result).join('\n').trim();
  if (text) return text;
  const structured = result?.structuredContent;
  return structured === undefined ? '' : JSON.stringify(structured);
}

function decodeResult(result) {
  const structured = result?.structuredContent;
  if (structured !== undefined && structured !== null) return parseIfString(structured);
  const text = textParts(result).join('\n').trim();
  if (!text) throw new Error('上游返回空响应');
  return parseIfString(text);
}

function resultError(result) {
  const message = resultText(result) || '上游工具返回错误';
  const error = new Error(message);
  if (AUTH_RE.test(message)) error.code = 'OBJECT_AUTH_REQUIRED';
  else if (NOT_FOUND_RE.test(message)) error.code = 'OBJECT_NOT_FOUND';
  return error;
}

function isParamError(error) {
  return PARAM_RE.test(error?.message ?? '');
}

function invoke(ctx, tool, args, signal) {
  return ctx.mcp.call(tool, args, signal ? { signal } : undefined);
}

function directArray(node, keys) {
  for (const key of keys) {
    if (Array.isArray(node[key])) return node[key];
  }
  return null;
}

function descendArray(node, keys, depth) {
  for (const key of [...keys, 'data', 'result']) {
    const found = findArray(node[key], keys, depth + 1);
    if (found) return found;
  }
  return null;
}

function findArray(node, keys, depth = 0) {
  if (Array.isArray(node)) return node;
  if (!isObject(node) || depth > 4) return null;
  return directArray(node, keys) ?? descendArray(node, keys, depth);
}

function extractRows(payload, plural) {
  const root = unwrapEnvelope(payload);
  const rows = findArray(root, [plural, 'items', 'results', 'list', 'nodes', 'edges', 'records']);
  if (!rows) throw new Error('上游列表响应中没有可识别的数据数组');
  return rows.map((row) => (isObject(row?.node) ? row.node : row)).filter(isObject);
}

function namedEntity(node, type) {
  if (Array.isArray(node)) return node.find(isObject) ?? null;
  if (!isObject(node)) return null;
  return isObject(node[type]) ? node[type] : null;
}

function selfEntity(node) {
  return isObject(node) && node.id !== undefined ? node : null;
}

function extractEntity(payload, type) {
  const root = unwrapEnvelope(payload);
  const data = unwrapEnvelope(isObject(root) ? root.data : undefined);
  return namedEntity(root, type)
    ?? namedEntity(data, type)
    ?? selfEntity(root)
    ?? selfEntity(data);
}

function requireEntity(payload, type, id) {
  const entity = extractEntity(payload, type);
  if (!isObject(entity)) throw notFound(type, id);
  return entity;
}

async function resolveFormOrOrder(ctx, type, workspace, id, signal) {
  const spec = GET_SPECS[type];
  let lastError;
  for (let index = 0; index < spec.keys.length; index += 1) {
    const args = { workspace, [spec.keys[index]]: id };
    const result = await invoke(ctx, spec.tool, args, signal);
    if (!result?.isError) return requireEntity(decodeResult(result), type, id);
    lastError = resultError(result);
    if (!isParamError(lastError) || index === spec.keys.length - 1) throw lastError;
  }
  throw lastError;
}

function rowMatchesId(row, id) {
  return PRODUCT_ID_KEYS.some((key) => {
    const value = row[key];
    return value !== undefined && value !== null && String(value) === id;
  });
}

function hasNoNextPage(info) {
  return info?.hasNextPage === false || info?.has_next_page === false;
}

function cursorValue(node) {
  for (const key of CURSOR_KEYS) {
    const value = node[key];
    if (typeof value === 'string' && value) return value;
  }
  return null;
}

function childCursor(node, depth) {
  for (const key of PAGE_CONTAINERS) {
    const token = nextCursor(node[key], depth + 1);
    if (token) return token;
  }
  return null;
}

function nextCursor(payload, depth = 0) {
  if (!isObject(payload) || depth > 4) return null;
  const info = payload.pageInfo ?? payload.pagination ?? payload;
  if (hasNoNextPage(info)) return null;
  const token = cursorValue(payload);
  return token ?? childCursor(payload, depth);
}

async function resolveProduct(ctx, workspace, id, signal) {
  let cursor = null;
  for (let page = 0; page < MAX_PRODUCT_PAGES; page += 1) {
    const args = cursor ? { workspace, cursor } : { workspace };
    const result = await invoke(ctx, 'list_products', args, signal);
    if (result?.isError) throw resultError(result);
    const payload = decodeResult(result);
    const hit = extractRows(payload, 'products').find((row) => rowMatchesId(row, id));
    if (hit) return hit;
    const next = nextCursor(payload);
    if (!next || next === cursor) break;
    cursor = next;
  }
  throw notFound('product', id);
}
