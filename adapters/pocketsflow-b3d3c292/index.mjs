const ADAPTER = 'pocketsflow-b3d3c292';

const ORDER_ID_FIELDS = ['id', 'order_id', 'orderId', '_id', 'uuid', 'number'];
const ORDER_LABEL_FIELDS = ['number', 'order_number', 'orderNumber', 'id'];
const PRODUCT_ID_FIELDS = ['id', 'product_id', 'productId', '_id', 'uuid', 'slug'];
const PRODUCT_LABEL_FIELDS = ['name', 'title', 'id'];

function fail(code, message, cause) {
  const error = new Error(message);
  error.code = code;
  if (cause) error.cause = cause;
  return error;
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isErrorResult(result) {
  return isRecord(result) && result.isError === true;
}

function contentText(result) {
  if (!isRecord(result) || !Array.isArray(result.content)) return '';
  return result.content
    .filter(part => isRecord(part) && typeof part.text === 'string')
    .map(part => part.text)
    .join(' ');
}

function errorText(result) {
  const text = contentText(result);
  const message = isRecord(result) && typeof result.message === 'string' ? result.message : '';
  return `${text} ${message}`.trim().slice(0, 500);
}

function mapError(result) {
  const text = errorText(result) || '上游工具返回错误';
  if (/unauth|forbidden|401|403|oauth|api key|credential|login|sign in/i.test(text)) {
    return fail('OBJECT_AUTH_REQUIRED', `需要 Pocketsflow 授权：${text}`);
  }
  if (/not found|404|no such|不存在/i.test(text)) {
    return fail('OBJECT_NOT_FOUND', `对象不存在：${text}`);
  }
  return fail('OBJECT_UPSTREAM_ERROR', `读取失败：${text}`);
}

function isArgError(text) {
  return /required|missing|invalid (argument|parameter|input|type)|expected|schema|validation|unrecognized|unknown (argument|parameter|field)|must be/i.test(text);
}

function payloadOf(result) {
  if (isErrorResult(result)) throw mapError(result);
  if (isRecord(result) && result.structuredContent != null) return result.structuredContent;
  const text = contentText(result);
  if (!text) throw fail('OBJECT_INVALID_RESPONSE', '上游未返回可解析内容');
  try {
    return JSON.parse(text);
  } catch (error) {
    throw fail('OBJECT_INVALID_RESPONSE', '上游文本内容不是合法 JSON', error);
  }
}

function unwrapRecord(value, keys) {
  if (!isRecord(value)) return null;
  for (const key of keys) {
    if (isRecord(value[key])) return value[key];
  }
  return value;
}

function toList(payload, keys) {
  if (Array.isArray(payload)) return payload;
  if (!isRecord(payload)) return null;
  for (const key of [...keys, 'items', 'results', 'data']) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  if (isRecord(payload.data)) return toList(payload.data, keys);
  return null;
}

function scalarId(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string') return null;
  const id = value.trim();
  return id ? encodeURIComponent(id) : null;
}

function idOf(record, fields) {
  if (!isRecord(record)) return null;
  for (const field of fields) {
    const id = scalarId(record[field]);
    if (id) return id;
  }
  return null;
}

function label(record, fields, prefix) {
  if (!isRecord(record)) return prefix;
  for (const field of fields) {
    const value = record[field];
    if (typeof value === 'string' && value.trim()) return `${prefix}：${value.trim()}`;
    if (typeof value === 'number' && Number.isFinite(value)) return `${prefix}：${value}`;
  }
  return prefix;
}

async function callRaw(name, args, ctx) {
  try {
    return await ctx.mcp.call(name, args);
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    throw fail('OBJECT_UPSTREAM_ERROR', `调用上游 ${name} 失败：${message}`, error);
  }
}

async function callTool(name, args, ctx) {
  const result = await callRaw(name, args, ctx);
  if (isErrorResult(result)) throw mapError(result);
  return result;
}

async function callOrderTool(tool, id, ctx) {
  let result = await callRaw(tool, { order_id: id }, ctx);
  if (!isErrorResult(result) || !isArgError(errorText(result))) return result;
  result = await callRaw(tool, { id }, ctx);
  if (!isErrorResult(result) || !isArgError(errorText(result))) return result;
  return callRaw(tool, { orderId: id }, ctx);
}

async function orderRows(ctx) {
  const result = await callTool('pocketsflow_list_orders', {}, ctx);
  const rows = toList(payloadOf(result), ['orders']);
  if (!rows) throw fail('OBJECT_INVALID_RESPONSE', '上游订单响应中缺少列表');
  return rows;
}

async function productRows(ctx) {
  const result = await callTool('pocketsflow_list_products', {}, ctx);
  const rows = toList(payloadOf(result), ['products']);
  if (!rows) throw fail('OBJECT_INVALID_RESPONSE', '上游商品响应中缺少列表');
  return rows;
}

function collection(type, rows, idFields, labelFields, prefix) {
  const items = [];
  for (const row of rows) {
    const id = idOf(row, idFields);
    if (id) items.push({ ref: `${ADAPTER}@${type}=${id}`, text: label(row, labelFields, prefix) });
  }
  if (rows.length && !items.length) {
    throw fail('OBJECT_INVALID_RESPONSE', `上游 ${type} 数据缺少可用 ID`);
  }
  return { type: 'collection', data: { items } };
}

function decodeRef(raw) {
  try {
    const id = decodeURIComponent(raw).trim();
    if (id) return id;
  } catch (error) {
    // 非法百分号编码按无效地址处理
  }
  throw fail('OBJECT_INVALID_REF', '无效的对象 ID');
}

async function resolveOrder(id, ctx) {
  const encoded = encodeURIComponent(id);
  try {
    const result = await callOrderTool('pocketsflow_get_order', id, ctx);
    if (!isErrorResult(result)) {
      const payload = payloadOf(result);
      const data = unwrapRecord(payload, ['order', 'data']);
      if (!isRecord(data)) throw fail('OBJECT_INVALID_RESPONSE', '订单响应不是对象');
      return { type: 'order', data };
    }
  } catch (error) {
    if (error && error.code === 'OBJECT_AUTH_REQUIRED') throw error;
  }

  const rows = await orderRows(ctx);
  const found = rows.find(row => idOf(row, ORDER_ID_FIELDS) === encoded);
  if (!found) throw fail('OBJECT_NOT_FOUND', `未找到订单：${id}`);
  return { type: 'order', data: found };
}

async function resolveProduct(id, ctx) {
  const encoded = encodeURIComponent(id);
  const rows = await productRows(ctx);
  const found = rows.find(row => idOf(row, PRODUCT_ID_FIELDS) === encoded);
  if (!found) throw fail('OBJECT_NOT_FOUND', `未找到商品：${id}`);
  return { type: 'product', data: found };
}

async function resolveCollection(kind, ctx) {
  if (kind === 'orders') {
    return collection('order', await orderRows(ctx), ORDER_ID_FIELDS, ORDER_LABEL_FIELDS, '订单');
  }
  if (kind === 'products') {
    return collection('product', await productRows(ctx), PRODUCT_ID_FIELDS, PRODUCT_LABEL_FIELDS, '商品');
  }
  throw fail('OBJECT_INVALID_REF', `未知集合：${kind}`);
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw fail('OBJECT_INVALID_REF', '地址必须是字符串');
  if (address.startsWith('collection=')) return resolveCollection(address.slice('collection='.length), ctx);
  const match = /^(order|product)=(.+)$/.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', `未知地址：${address}`);
  const id = decodeRef(match[2]);
  return match[1] === 'order' ? resolveOrder(id, ctx) : resolveProduct(id, ctx);
}
