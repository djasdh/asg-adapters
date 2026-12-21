const ADAPTER_ID = 'walmart-by-kompy-9bc39360';
const ITEM_ID_PATTERN = '\\d{1,20}';

function failure(code, message) {
  return Object.assign(new Error(message), { code });
}

function invalidRef() {
  return failure(
    'OBJECT_INVALID_REF',
    '未知地址，应为 product=、price= 或 review= 加 Walmart 商品 ID',
  );
}

function invalidResponse() {
  return failure('OBJECT_INVALID_RESPONSE', '上游响应格式异常');
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseItemId(address, type) {
  const match = new RegExp(`^${type}=(${ITEM_ID_PATTERN})$`).exec(address);
  if (!match) throw invalidRef();
  return match[1];
}

function textOf(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  const part = parts.find(
    (item) => item?.type === 'text' && typeof item.text === 'string',
  );
  return part?.text ?? '';
}

function upstreamFailure(result) {
  const message = textOf(result) || '上游返回错误';
  const auth = /(\b401\b|\b403\b|api[ _-]?key|unauthori[sz]ed|forbidden)/i.test(
    message,
  );
  if (auth) {
    return failure(
      'OBJECT_AUTH_REQUIRED',
      '上游要求认证，请配置 KOMPY_API_KEY',
    );
  }
  const missing = /(\b404\b|not found|no product|no item)/i.test(message);
  if (missing) {
    return failure('OBJECT_NOT_FOUND', '上游未找到该商品');
  }
  return failure(
    'OBJECT_UNAVAILABLE',
    `上游读取失败：${message.slice(0, 240)}`,
  );
}

function decode(result) {
  if (result?.isError) throw upstreamFailure(result);
  if (isObject(result?.structuredContent)) return result.structuredContent;
  const text = textOf(result);
  if (!text) throw invalidResponse();
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw invalidResponse();
  }
  if (!isObject(payload)) throw invalidResponse();
  return payload;
}

function unwrapData(payload) {
  if (Object.prototype.hasOwnProperty.call(payload, 'data')) return payload.data;
  return payload;
}

async function readData(ctx, tool, itemId) {
  let result;
  try {
    result = await ctx.mcp.call(tool, { item_id: itemId });
  } catch (error) {
    if (typeof error?.code === 'string') throw error;
    throw failure(
      'OBJECT_UNAVAILABLE',
      `上游调用失败：${error?.message ?? '未知错误'}`,
    );
  }
  return unwrapData(decode(result));
}

function requireObject(value) {
  if (!isObject(value)) throw invalidResponse();
  return value;
}

function productData(raw) {
  const envelope = requireObject(raw);
  const product = isObject(envelope.product) ? envelope.product : envelope;
  const identityKeys = [
    'title',
    'name',
    'item_id',
    'us_item_id',
    'id',
    'sku',
  ];
  const identified = identityKeys.some((key) => {
    const value = product[key];
    if (typeof value === 'string') return value.trim().length > 0;
    return value !== undefined && value !== null;
  });
  if (!identified) throw invalidResponse();
  return envelope;
}

function listData(raw, keys, wrapperKey) {
  if (Array.isArray(raw)) return { [wrapperKey]: raw };
  const data = requireObject(raw);
  if (!keys.some((key) => Array.isArray(data[key]))) {
    throw invalidResponse();
  }
  return data;
}

function linksFor(itemId, omittedType) {
  const relations = [
    ['product', 'Walmart 商品详情'],
    ['price', '商品价格历史'],
    ['review', '商品评价'],
  ];
  const links = {};
  for (const [type, text] of relations) {
    if (type === omittedType) continue;
    links[type] = {
      ref: `${ADAPTER_ID}@${type}=${itemId}`,
      text,
    };
  }
  return links;
}

async function resolveProduct(address, ctx) {
  const itemId = parseItemId(address, 'product');
  const raw = await readData(ctx, 'product', itemId);
  return {
    type: 'product',
    data: productData(raw),
    links: linksFor(itemId, 'product'),
  };
}

async function resolvePrice(address, ctx) {
  const itemId = parseItemId(address, 'price');
  const raw = await readData(ctx, 'history_product', itemId);
  const keys = ['price_history', 'history', 'prices', 'items', 'results'];
  return {
    type: 'price',
    data: listData(raw, keys, 'price_history'),
    links: linksFor(itemId, 'price'),
  };
}

async function resolveReview(address, ctx) {
  const itemId = parseItemId(address, 'review');
  const raw = await readData(ctx, 'reviews', itemId);
  const keys = ['reviews', 'items', 'results'];
  return {
    type: 'review',
    data: listData(raw, keys, 'reviews'),
    links: linksFor(itemId, 'review'),
  };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw invalidRef();
  if (address.startsWith('product=')) return resolveProduct(address, ctx);
  if (address.startsWith('price=')) return resolvePrice(address, ctx);
  if (address.startsWith('review=')) return resolveReview(address, ctx);
  throw invalidRef();
}
