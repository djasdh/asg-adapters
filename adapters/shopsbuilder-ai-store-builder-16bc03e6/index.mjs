const ADAPTER = 'shopsbuilder-ai-store-builder-16bc03e6';
const AUTH_RE = /(oauth|unauthori[sz]ed|not\s+(?:signed|logged)\s+in|sign[ -]?in|authentication|401)/i;
const LABELS = { store: '商店', product: '商品', order: '订单', inventory: '库存' };

function apiError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function invalidRef(message) {
  return apiError('OBJECT_INVALID_REF', message);
}

function shapeError(message) {
  return apiError('UPSTREAM_INVALID_RESPONSE', message || '上游响应结构无法识别');
}

function textOf(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter(part => part && typeof part.text === 'string')
    .map(part => part.text)
    .join('\n');
}

function decodeResult(result) {
  if (result && result.structuredContent != null) return result.structuredContent;
  const text = textOf(result);
  if (!text) throw shapeError('上游未返回可解析内容');
  try {
    return JSON.parse(text);
  } catch (_error) {
    return text;
  }
}

function upstreamError(result) {
  const reason = textOf(result) || '上游工具返回错误';
  const code = AUTH_RE.test(reason) ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR';
  return apiError(code, reason);
}

function mapThrown(error) {
  if (error && typeof error.code === 'string') return error;
  const message = error && error.message ? error.message : '上游调用失败';
  const code = AUTH_RE.test(message) ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR';
  return apiError(code, message);
}

async function callTool(ctx, name, args) {
  let result;
  try {
    result = await ctx.mcp.call(name, args || {});
  } catch (error) {
    throw mapThrown(error);
  }
  if (result && result.isError) throw upstreamError(result);
  return decodeResult(result);
}

function firstArray(candidates) {
  const found = candidates.find(Array.isArray);
  if (!found) throw shapeError();
  return found;
}

function rowsOf(data, key) {
  if (Array.isArray(data)) return data;
  if (data == null || typeof data !== 'object') throw shapeError();
  return firstArray([data[key], data.items, ...Object.values(data)]);
}

function ensureObject(data) {
  if (data == null || typeof data !== 'object' || Array.isArray(data)) throw shapeError();
  if (Object.keys(data).length === 0) throw shapeError('上游返回空对象');
  return data;
}

function idValue(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'string' && value.trim()) return value.trim();
  return null;
}

function rawId(kind, row) {
  if (row == null || typeof row !== 'object') return null;
  return idValue(row.id) ?? idValue(row[`${kind}_id`]);
}

function refFor(kind, id) {
  return `${ADAPTER}@${kind}=${encodeURIComponent(id)}`;
}

function labelOf(kind, row, id) {
  const value = row.name ?? row.title ?? row.number ?? row.slug ?? row.storefrontUrl;
  return `${LABELS[kind] || kind}：${value == null ? id : String(value)}`;
}

function toItems(kind, rows) {
  return rows.map(row => {
    const id = rawId(kind, row);
    if (!id) throw shapeError(`${kind} 列表记录缺少可用 id`);
    return { ref: refFor(kind, id), text: labelOf(kind, row, id) };
  });
}

function tokenOf(selector) {
  if (['page', 'list', 'current'].includes(selector)) throw invalidRef('此处需要对象标识');
  try {
    const value = decodeURIComponent(selector);
    if (value) return value;
  } catch (_error) {
    // 统一在下方抛出地址错误。
  }
  throw invalidRef('对象标识编码无效');
}

function splitAddress(address) {
  if (typeof address !== 'string' || !address) throw invalidRef('地址不能为空');
  const at = address.indexOf('@');
  const body = at >= 0 ? address.slice(at + 1) : address;
  const eq = body.indexOf('=');
  if (eq <= 0 || eq === body.length - 1) throw invalidRef('地址应形如 类型=选择器');
  return { kind: body.slice(0, eq), selector: body.slice(eq + 1) };
}

function single(kind, rows, id, links) {
  const row = rows.find(item => rawId(kind, item) === id);
  if (!row) throw apiError('OBJECT_NOT_FOUND', `未找到 ${kind}=${encodeURIComponent(id)}`);
  const result = { type: kind, data: row };
  if (links) result.links = links;
  return result;
}

const STORE_LINKS = {
  products: { ref: refFor('product', 'page'), text: '当前商店商品列表' },
  orders: { ref: refFor('order', 'page'), text: '当前商店最近订单' },
  inventory: { ref: refFor('inventory', 'current'), text: '当前商店库存与补货评估' }
};

async function resolveStore(selector, ctx) {
  if (selector === 'list') {
    const rows = rowsOf(await callTool(ctx, 'list_stores', {}), 'stores');
    return { type: 'store', data: { items: toItems('store', rows) } };
  }
  if (selector === 'current') {
    const data = ensureObject(await callTool(ctx, 'current_store', {}));
    return { type: 'store', data, links: STORE_LINKS };
  }
  const id = tokenOf(selector);
  const rows = rowsOf(await callTool(ctx, 'list_stores', {}), 'stores');
  return single('store', rows, id, STORE_LINKS);
}

async function resolveProduct(selector, ctx) {
  const id = selector === 'page' ? null : tokenOf(selector);
  const rows = rowsOf(await callTool(ctx, 'products', {}), 'products');
  if (id === null) return { type: 'product', data: { items: toItems('product', rows) } };
  return single('product', rows, id);
}

async function resolveOrder(selector, ctx) {
  const id = selector === 'page' ? null : tokenOf(selector);
  const rows = rowsOf(await callTool(ctx, 'orders', {}), 'orders');
  if (id === null) return { type: 'order', data: { items: toItems('order', rows) } };
  return single('order', rows, id);
}

async function resolveInventory(selector, ctx) {
  if (selector !== 'current') throw invalidRef('inventory 仅支持 inventory=current');
  const data = ensureObject(await callTool(ctx, 'restock_assessment', {}));
  return { type: 'inventory', data };
}

export async function resolve(address, _options, ctx) {
  const parsed = splitAddress(address);
  const handlers = {
    store: resolveStore,
    product: resolveProduct,
    order: resolveOrder,
    inventory: resolveInventory
  };
  const handler = handlers[parsed.kind];
  if (!handler) throw invalidRef(`未知对象类型：${parsed.kind}`);
  if (!ctx || !ctx.mcp || typeof ctx.mcp.call !== 'function') {
    throw apiError('UPSTREAM_UNAVAILABLE', '缺少 MCP 调用上下文');
  }
  return handler(parsed.selector, ctx);
}
