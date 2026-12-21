const ADAPTER_ID = 'cobolynk-aeb0cf7a';

const SOURCES = Object.freeze({
  listOrders: 'cobolynk_aeb0cf7a_list_orders',
  getOrder: 'cobolynk_aeb0cf7a_get_order',
  listProducts: 'cobolynk_aeb0cf7a_list_products',
  getProduct: 'cobolynk_aeb0cf7a_get_product',
  getEarnings: 'cobolynk_aeb0cf7a_get_earnings'
});

const ORDER_ROW_KEYS = ['orders', 'items', 'results', 'rows', 'records', 'list', 'data'];
const PRODUCT_ROW_KEYS = ['products', 'items', 'results', 'rows', 'records', 'list', 'data'];
const ORDER_ID_KEYS = ['number', 'orderNumber', 'order_number', 'orderNo', 'order_no', 'id'];
const PRODUCT_ID_KEYS = ['id', 'productId', 'product_id', 'sku'];

function failure(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function usable(value) {
  if (typeof value === 'number') return Number.isFinite(value);
  return typeof value === 'string' && value.trim() !== '';
}

function field(row, keys) {
  const value = keys.map((key) => row?.[key]).find(usable);
  return value === undefined ? null : String(value).trim();
}

function textFrom(result) {
  const items = Array.isArray(result?.content) ? result.content : [];
  const part = items.find((item) => item && item.type === 'text' && typeof item.text === 'string');
  return part ? part.text : null;
}

function parseJson(text) {
  if (typeof text !== 'string' || text.trim() === '') return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function errorText(result) {
  const text = textFrom(result);
  return text && text.trim() ? text.replace(/\s+/g, ' ').slice(0, 500) : '上游工具返回错误';
}

function readPayload(result) {
  if (!result) throw failure('上游无响应', 'OBJECT_UPSTREAM_ERROR');
  if (result.isError) throw failure(errorText(result), 'OBJECT_UPSTREAM_ERROR');
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const payload = parseJson(textFrom(result));
  if (payload === null) throw failure('上游返回无法解析的响应', 'OBJECT_UPSTREAM_ERROR');
  return payload;
}

async function callRead(ctx, source, args, signal) {
  const options = signal ? { signal } : {};
  const result = await ctx.mcp.call(source, args, options);
  return readPayload(result);
}

function decodeValue(raw) {
  if (typeof raw !== 'string' || raw === '') {
    throw failure('引用缺少标识', 'OBJECT_INVALID_REF');
  }
  try {
    return decodeURIComponent(raw);
  } catch {
    throw failure('引用标识编码无效', 'OBJECT_INVALID_REF');
  }
}

async function resolveOrder(raw, signal, ctx) {
  const number = decodeValue(raw);
  const data = await callRead(ctx, SOURCES.getOrder, { number }, signal);
  return { type: 'order', data };
}

async function resolveProduct(raw, signal, ctx) {
  const id = decodeValue(raw);
  const data = await callRead(ctx, SOURCES.getProduct, { id }, signal);
  return { type: 'product', data };
}

async function resolveEarnings(raw, signal, ctx) {
  if (raw !== 'today') throw failure('仅支持 earnings=today', 'OBJECT_INVALID_REF');
  const data = await callRead(ctx, SOURCES.getEarnings, {}, signal);
  return { type: 'earnings', data };
}

export async function resolve(address, { signal } = {}, ctx) {
  const match = /^([a-z]+)=(.+)$/.exec(address);
  if (!match) throw failure('未知地址', 'OBJECT_INVALID_REF');
  const [, kind, raw] = match;
  if (kind === 'order') return resolveOrder(raw, signal, ctx);
  if (kind === 'product') return resolveProduct(raw, signal, ctx);
  if (kind === 'earnings') return resolveEarnings(raw, signal, ctx);
  throw failure('未知对象类型', 'OBJECT_INVALID_REF');
}

function rowsFrom(data, keys) {
  if (Array.isArray(data)) return data;
  if (typeof data !== 'object' || data === null) return [];
  const found = keys.map((key) => data[key]).find(Array.isArray);
  return found ?? [];
}

function snippet(row) {
  const raw = JSON.stringify(row) ?? '';
  return raw.replace(/\s+/g, ' ').slice(0, 260);
}

function refOf(kind, id) {
  return `${ADAPTER_ID}@${kind}=${encodeURIComponent(id)}`;
}

function candidate(kind, id, row) {
  const label = kind === 'order' ? '订单' : '商品';
  return { ref: refOf(kind, id), text: `${label} ${id} · ${snippet(row)}` };
}

function tokensFrom(query) {
  return String(query ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);
}

function matches(row, tokens) {
  const haystack = JSON.stringify(row).toLowerCase();
  return tokens.every((token) => haystack.includes(token));
}

function hitsFrom(rows, idKeys, kind, tokens, limit) {
  const hits = [];
  for (const row of rows) {
    if (hits.length >= limit) break;
    const id = field(row, idKeys);
    if (id && matches(row, tokens)) hits.push(candidate(kind, id, row));
  }
  return hits;
}

async function safeList(ctx, source, keys, signal) {
  try {
    const data = await callRead(ctx, source, {}, signal);
    return rowsFrom(data, keys);
  } catch {
    return null;
  }
}

function recallLimit(options) {
  const value = Number(options?.recallLimit);
  if (!Number.isFinite(value) || value <= 0) return 20;
  return Math.min(Math.floor(value), 50);
}

function searchFailure(started, error) {
  const message = error instanceof Error && error.message ? error.message : '搜索失败';
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: { kind: 'api', message }
  };
}

function buildSearchResult(input) {
  const { started, tokens, limit, orders, products } = input;
  if (orders === null && products === null) {
    return searchFailure(started, new Error('订单列表与商品列表读取均失败'));
  }
  const orderHits = hitsFrom(orders ?? [], ORDER_ID_KEYS, 'order', tokens, limit);
  const remaining = Math.max(limit - orderHits.length, 0);
  const productHits = hitsFrom(products ?? [], PRODUCT_ID_KEYS, 'product', tokens, remaining);
  return {
    ok: true,
    latencyMs: Date.now() - started,
    results: [...orderHits, ...productHits].slice(0, limit)
  };
}

async function searchUpstream(query, options, ctx) {
  const started = Date.now();
  try {
    const tokens = tokensFrom(query);
    if (tokens.length === 0) {
      return searchFailure(started, new Error('查询不能为空'));
    }
    const [orders, products] = await Promise.all([
      safeList(ctx, SOURCES.listOrders, ORDER_ROW_KEYS, options?.signal),
      safeList(ctx, SOURCES.listProducts, PRODUCT_ROW_KEYS, options?.signal)
    ]);
    return buildSearchResult({
      started,
      tokens,
      limit: recallLimit(options),
      orders,
      products
    });
  } catch (error) {
    return searchFailure(started, error);
  }
}

export const engine = {
  id: 'gateway.search:cobolynk-aeb0cf7a',
  group: 'gateway.search',
  name: 'cobolynk-aeb0cf7a',
  displayName: 'Cobolynk 店铺',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['今天有哪些订单', '哪些商品库存不足', '买家姓名或商品名称']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      return searchUpstream(query, options, ctx);
    }
  }
};
