const ADAPTER_ID = 'ecomdrive-afede7a8';

const STORE_KEYS = [
  'businesses', 'authorized_businesses', 'workspaces',
  'stores', 'accounts', 'organizations', 'tenants',
];
const ORDER_KEYS = ['orders', 'items', 'records', 'rows'];
const INVENTORY_KEYS = ['products', 'inventory', 'inventories', 'items', 'records', 'rows'];

const STORE_FIELDS = [
  'id', 'business_id', 'businessId', 'store_id', 'storeId',
  'workspace_id', 'workspaceId', 'slug', 'code',
];
const ORDER_FIELDS = [
  'id', 'order_id', 'orderId', 'order_number', 'orderNumber',
  'invoice_no', 'invoice_number', 'invoiceNo', 'number', 'code',
];
const INVENTORY_FIELDS = [
  'id', 'product_id', 'productId', 'sku', 'SKU',
  'product_sku', 'productSku', 'variant_sku', 'variantSku',
  'code', 'barcode',
];

const AUTH_PATTERN = /auth|oauth|unauthor|forbidden|token|401|403/i;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function textOf(result) {
  const content = result?.content;
  if (!Array.isArray(content)) return '';
  const part = content.find(item => item?.type === 'text' && typeof item?.text === 'string');
  return part ? part.text : '';
}

function parseResult(result) {
  if (!result) throw fail('OBJECT_UPSTREAM_ERROR', '上游未返回结果');
  if (result.isError) {
    const message = textOf(result);
    if (AUTH_PATTERN.test(message)) {
      throw fail('OBJECT_AUTH_REQUIRED', '需要 EcomDrive 授权或有效的个人访问令牌');
    }
    throw fail('OBJECT_UPSTREAM_ERROR', message || '上游工具返回错误');
  }
  if (result.structuredContent != null) return result.structuredContent;
  const text = textOf(result);
  if (!text) throw fail('OBJECT_UPSTREAM_ERROR', '上游未返回可解析的数据');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('OBJECT_UPSTREAM_ERROR', '上游返回的文本不是 JSON');
  }
}

function findArray(value, keys, depth = 0) {
  if (Array.isArray(value)) return value;
  if (!isObject(value) || depth > 2) return null;
  const direct = keys.map(key => value[key]).find(Array.isArray);
  if (direct) return direct;
  return ['data', 'result', 'payload']
    .map(key => findArray(value[key], keys, depth + 1))
    .find(Boolean) || null;
}

function normalize(value) {
  return value === undefined || value === null ? '' : String(value).trim().toLowerCase();
}

function matches(record, id, fields) {
  const wanted = normalize(id);
  if (!wanted || !isObject(record)) return false;
  return fields.some(field => normalize(record[field]) === wanted);
}

function locate(records, id, fields) {
  if (!Array.isArray(records)) return null;
  return records.find(record => matches(record, id, fields)) || null;
}

function selectRecord(payload, id, listKeys, fields, label) {
  const records = findArray(payload, listKeys);
  const found = locate(records, id, fields)
    || (matches(payload, id, fields) ? payload : null);
  if (!found) throw fail('OBJECT_NOT_FOUND', `未找到${label}：${id}`);
  return found;
}

async function callTool(ctx, tool, args) {
  const result = await ctx.mcp.call(tool, args);
  return parseResult(result);
}

async function queryById(ctx, tool, id, listKeys, fields, label) {
  const payload = await callTool(ctx, tool, { search: id });
  return selectRecord(payload, id, listKeys, fields, label);
}

async function fetchStore(ctx, id) {
  const payload = await callTool(ctx, 'get_workspace_context', {});
  return selectRecord(payload, id, STORE_KEYS, STORE_FIELDS, '商家');
}

async function fetchOrder(ctx, id) {
  return queryById(ctx, 'query_orders', id, ORDER_KEYS, ORDER_FIELDS, '订单');
}

async function fetchInventory(ctx, id) {
  return queryById(ctx, 'query_products', id, INVENTORY_KEYS, INVENTORY_FIELDS, '库存商品');
}

function parseAddress(address) {
  const match = /^(store|order|inventory)=([^\s]+)$/.exec(String(address).trim());
  if (!match) throw fail('OBJECT_INVALID_REF', '未知的 EcomDrive 地址');
  let id;
  try {
    id = decodeURIComponent(match[2]);
  } catch {
    throw fail('OBJECT_INVALID_REF', 'EcomDrive 地址中的标识无法解码');
  }
  if (!id) throw fail('OBJECT_INVALID_REF', 'EcomDrive 地址缺少对象标识');
  return { type: match[1], id };
}

export async function resolve(address, { signal, version }, ctx) {
  const { type, id } = parseAddress(address);
  let data;
  if (type === 'store') data = await fetchStore(ctx, id);
  else if (type === 'order') data = await fetchOrder(ctx, id);
  else data = await fetchInventory(ctx, id);
  return { type, data };
}
