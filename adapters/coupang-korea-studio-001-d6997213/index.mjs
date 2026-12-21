const ADAPTER = 'coupang-korea-studio-001-d6997213';
const ACTOR = 'studio001/coupang-search-detail-pro-api';
const DETAILS_TOOL = 'coupang_korea_studio001_actor_details';
const ACTOR_TOOL = 'coupang_korea_studio001_actor';

const KEY_FIELDS = ['keyword', 'keywords', 'searchQueries', 'searchQuery', 'searchTerms', 'searchTerm', 'queries', 'query', 'search', 'term', 'terms'];
const URL_FIELDS = ['productUrls', 'productUrl', 'urls', 'url', 'startUrls', 'startUrl', 'coupangUrls', 'coupangUrl', 'links', 'link'];
const LIMIT_FIELDS = ['maxResults', 'maxItems', 'maxProducts', 'resultsLimit', 'limit', 'count', 'topN', 'top'];
const ITEM_KEYS = ['items', 'results', 'datasetItems', 'rows', 'data'];
const SUMMARY_FIELDS = [
  ['salePrice', '价格'],
  ['originalPrice', '原价'],
  ['discountRate', '折扣'],
  ['rating', '评分'],
  ['reviewCount', '评论'],
  ['stock', '库存'],
  ['rocket', 'Rocket'],
  ['deliveryText', '配送']
];

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function maybeJson(value) {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function responseText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join(' ')
    .trim();
}

function parseStructured(result) {
  if (result?.structuredContent !== undefined && result?.structuredContent !== null) {
    return maybeJson(result.structuredContent);
  }
  return maybeJson(responseText(result));
}

function callError(result) {
  const message = responseText(result) || '上游 MCP 调用失败';
  const authRelated = /bearer|token|unauthor|authorization|401|apify account|credentials/i.test(message);
  return Object.assign(new Error(message.slice(0, 400)), {
    code: authRelated ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR'
  });
}

async function loadSchema(ctx) {
  const result = await ctx.mcp.call(DETAILS_TOOL, {
    actor: ACTOR,
    output: { inputSchema: true }
  });
  if (result.isError) throw callError(result);
  const payload = parseStructured(result);
  const schema = maybeJson(payload?.actorInfo?.inputSchema ?? payload?.inputSchema);
  if (!schema || !isObject(schema) || !isObject(schema.properties)) {
    fail('OBJECT_UPSTREAM_ERROR', '未能从 fetch-actor-details 获取 Actor 输入 Schema');
  }
  return schema;
}

let schemaPromise;

async function actorSchema(ctx) {
  if (!schemaPromise) {
    schemaPromise = loadSchema(ctx).catch((error) => {
      schemaPromise = undefined;
      throw error;
    });
  }
  return schemaPromise;
}

function schemaProps(schema) {
  const props = schema?.properties;
  return isObject(props) ? props : {};
}

function pickKey(props, names) {
  const keys = Object.keys(props);
  for (const name of names) {
    const hit = keys.find((key) => key.toLowerCase() === name.toLowerCase());
    if (hit) return hit;
  }
  return undefined;
}

function isArrayProp(prop) {
  return prop?.type === 'array' || (Array.isArray(prop?.type) && prop.type.includes('array'));
}

function putValue(input, key, value, prop) {
  input[key] = isArrayProp(prop) ? [value] : value;
}

function buildSearchInput(schema, keyword, limit) {
  const props = schemaProps(schema);
  const key = pickKey(props, KEY_FIELDS);
  if (!key) fail('OBJECT_UPSTREAM_ERROR', 'Actor 输入 Schema 缺少关键词字段');
  const input = {};
  putValue(input, key, keyword, props[key]);
  const detailsKey = pickKey(props, ['includeDetails']);
  if (detailsKey) input[detailsKey] = false;
  const limitKey = pickKey(props, LIMIT_FIELDS);
  if (limitKey && Number.isFinite(limit)) input[limitKey] = Math.floor(limit);
  return input;
}

function buildProductInput(schema, productId) {
  const props = schemaProps(schema);
  const input = {};
  const urlKey = pickKey(props, URL_FIELDS);
  if (urlKey) {
    putValue(input, urlKey, `https://www.coupang.com/vp/products/${productId}`, props[urlKey]);
  } else {
    const key = pickKey(props, KEY_FIELDS);
    if (!key) fail('OBJECT_UPSTREAM_ERROR', 'Actor 输入 Schema 未提供可用的 URL 或关键词字段');
    putValue(input, key, productId, props[key]);
  }
  const detailsKey = pickKey(props, ['includeDetails']);
  if (detailsKey) input[detailsKey] = true;
  return input;
}

function itemsAt(value) {
  if (Array.isArray(value)) return value;
  if (isObject(value) && Array.isArray(value.items)) return value.items;
  return null;
}

function extractItems(payload) {
  if (Array.isArray(payload)) return payload;
  if (!isObject(payload)) return null;
  for (const key of ITEM_KEYS) {
    const found = itemsAt(payload[key]);
    if (found) return found;
  }
  return null;
}

async function callActor(input, ctx) {
  const result = await ctx.mcp.call(ACTOR_TOOL, input);
  if (result.isError) throw callError(result);
  const items = extractItems(parseStructured(result));
  if (!items) fail('OBJECT_UPSTREAM_ERROR', '上游 Actor 响应未包含可解析的数据集条目');
  return items;
}

function first(obj, keys) {
  if (!isObject(obj)) return undefined;
  for (const key of keys) {
    const value = obj[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function compact(obj) {
  const out = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) out[key] = value;
  }
  return out;
}

function normalizeOptions(list) {
  if (!Array.isArray(list)) return undefined;
  return list
    .filter(isObject)
    .map((option) => compact({
      vendorItemId: first(option, ['vendorItemId', 'vendor_item_id', 'itemId', 'id']),
      optionName: first(option, ['optionName', 'option_name', 'name', 'label', 'option', 'title']),
      price: first(option, ['salePrice', 'sale_price', 'price', 'finalPrice']),
      stock: first(option, ['stock', 'stockQuantity', 'stockStatus', 'availability', 'inStock', 'soldOut'])
    }));
}

function nestedObject(src) {
  return [src.details, src.product, src.detail].find(isObject);
}

function normalize(item) {
  const src = isObject(item) ? item : {};
  const nested = nestedObject(src);
  const merged = nested ? { ...src, ...nested } : src;
  return {
    productId: first(merged, ['productId', 'product_id', 'id']),
    itemId: first(merged, ['itemId', 'item_id']),
    vendorItemId: first(merged, ['vendorItemId', 'vendor_item_id']),
    title: first(merged, ['title', 'name', 'productName', 'product_name']),
    brand: first(merged, ['brand', 'brandName', 'brand_name']),
    category: first(merged, ['categoryPath', 'category', 'categories']),
    url: first(merged, ['url', 'productUrl', 'product_url', 'link']),
    image: first(merged, ['image', 'imageUrl', 'image_url', 'thumbnail']),
    images: first(merged, ['images']),
    description: first(merged, ['description']),
    seller: first(merged, ['seller', 'sellerName', 'vendorName', 'vendor']),
    rating: first(merged, ['rating', 'ratingValue']),
    reviewCount: first(merged, ['reviewCount', 'review_count', 'reviews']),
    organicRank: first(merged, ['organicRank', 'rank', 'searchRank']),
    isAd: first(merged, ['isAd', 'is_ad', 'ad', 'isSponsored', 'sponsored']),
    rocket: first(merged, ['rocket', 'rocketDelivery', 'rocketFlags', 'badges', 'deliveryBadges']),
    deliveryText: first(merged, ['deliveryText', 'delivery', 'deliveryInfo']),
    salePrice: first(merged, ['salePrice', 'sale_price', 'price', 'finalPrice', 'discountedPrice']),
    originalPrice: first(merged, ['originalPrice', 'original_price', 'listPrice', 'regularPrice']),
    discountRate: first(merged, ['discountRate', 'discount_rate', 'discount']),
    unitPrice: first(merged, ['unitPrice', 'unit_price', 'pricePerUnit']),
    currency: first(merged, ['currency', 'currencyCode']),
    stock: first(merged, ['stock', 'stockQuantity', 'quantity']),
    stockStatus: first(merged, ['stockStatus', 'stock_status', 'availability']),
    inStock: first(merged, ['inStock', 'in_stock', 'available']),
    soldOut: first(merged, ['soldOut', 'sold_out']),
    priceChange: first(merged, ['priceChange', 'price_change']),
    rankChange: first(merged, ['rankChange', 'rank_change']),
    changeReasons: first(merged, ['changeReasons', 'change_reasons']),
    alert: first(merged, ['alert']),
    options: normalizeOptions(first(merged, ['options', 'skus', 'variants']))
  };
}

function ref(type, id) {
  return `${ADAPTER}@${type}=${id}`;
}

function linksFor(type, id, title) {
  const text = title !== undefined && title !== null ? String(title) : undefined;
  const links = {};
  for (const target of ['product', 'price', 'stock']) {
    if (target === type) continue;
    links[target] = compact({ ref: ref(target, id), text });
  }
  return links;
}

function matchesId(item, id) {
  const data = normalize(item);
  if (data.productId !== undefined && String(data.productId) === id) return true;
  const url = String(data.url ?? '');
  return url.includes(`/products/${id}`) || url.includes(`productId=${id}`);
}

function findProduct(items, id) {
  const exact = items.find((item) => matchesId(item, id));
  if (exact) return exact;
  if (items.length === 1) {
    const data = normalize(items[0]);
    const pid = data.productId ?? data.itemId;
    if (pid === undefined || pid === null || String(pid) === id) return items[0];
  }
  return null;
}

async function fetchProduct(productId, ctx) {
  const schema = await actorSchema(ctx);
  const items = await callActor(buildProductInput(schema, productId), ctx);
  const match = findProduct(items, productId);
  if (!match) fail('OBJECT_NOT_FOUND', `未找到商品 ${productId}`);
  return normalize(match);
}

function productData(data, id) {
  return compact({
    productId: String(data.productId ?? id),
    itemId: data.itemId,
    vendorItemId: data.vendorItemId,
    title: data.title,
    brand: data.brand,
    category: data.category,
    url: data.url,
    image: data.image,
    images: data.images,
    description: data.description,
    seller: data.seller,
    rating: data.rating,
    reviewCount: data.reviewCount,
    organicRank: data.organicRank,
    isAd: data.isAd,
    rocket: data.rocket,
    deliveryText: data.deliveryText,
    salePrice: data.salePrice,
    originalPrice: data.originalPrice,
    discountRate: data.discountRate,
    unitPrice: data.unitPrice,
    currency: data.currency,
    options: data.options
  });
}

function priceData(data, id) {
  const options = data.options?.map((option) => compact({
    vendorItemId: option.vendorItemId,
    optionName: option.optionName,
    price: option.price
  }));
  return compact({
    productId: String(data.productId ?? id),
    title: data.title,
    currency: data.currency,
    price: data.salePrice,
    originalPrice: data.originalPrice,
    discountRate: data.discountRate,
    unitPrice: data.unitPrice,
    priceChange: data.priceChange,
    changeReasons: data.changeReasons,
    alert: data.alert,
    options
  });
}

function stockState(value) {
  if (value === undefined || value === null) return { inStock: undefined, status: undefined };
  if (typeof value === 'boolean') return { inStock: value, status: value ? 'in_stock' : 'out_of_stock' };
  if (typeof value === 'number') return { inStock: value > 0, status: value > 0 ? 'in_stock' : 'out_of_stock' };
  const text = String(value);
  const out = /out|sold|unavailable|품절|없음|false|^0$|^no$/i.test(text);
  return { inStock: !out, status: text };
}

function stockData(data, id) {
  const base = stockState(data.stock);
  const declared = stockState(data.inStock ?? (data.soldOut !== undefined ? !data.soldOut : undefined));
  const inStock = declared.inStock !== undefined ? declared.inStock : base.inStock;
  const options = data.options?.map((option) => compact({
    vendorItemId: option.vendorItemId,
    optionName: option.optionName,
    stock: option.stock,
    inStock: stockState(option.stock).inStock
  }));
  return compact({
    productId: String(data.productId ?? id),
    title: data.title,
    stock: data.stock,
    stockStatus: data.stockStatus ?? base.status,
    inStock,
    soldOut: data.soldOut,
    options
  });
}

export async function resolve(address, context, ctx) {
  const match = /^(product|price|stock)=(\d{1,20})$/.exec(String(address ?? ''));
  if (!match) fail('OBJECT_INVALID_REF', '未知地址，应为 product=<商品ID>、price=<商品ID> 或 stock=<商品ID>');
  const type = match[1];
  const id = match[2];
  const data = await fetchProduct(id, ctx);
  if (type === 'product') {
    return { type, data: productData(data, id), links: linksFor(type, id, data.title) };
  }
  if (type === 'price') {
    return { type, data: priceData(data, id), links: linksFor(type, id, data.title) };
  }
  return { type, data: stockData(data, id), links: linksFor(type, id, data.title) };
}

function formatValue(value) {
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

function resultText(data) {
  const head = [];
  if (data.organicRank !== undefined) head.push(`#${data.organicRank}`);
  if (data.isAd === true) head.push('广告');
  if (data.title !== undefined) head.push(String(data.title));
  const tail = SUMMARY_FIELDS
    .filter(([key]) => data[key] !== undefined && data[key] !== null)
    .map(([key, label]) => `${label} ${formatValue(data[key])}`);
  if (data.url !== undefined) tail.push(String(data.url));
  const text = [...head, ...tail].join(' | ').replace(/\s+/g, ' ').trim();
  return text || `商品 ${data.productId}`;
}

function toResult(item) {
  const data = normalize(item);
  const id = data.productId;
  if (id === undefined || id === null || !/^\d+$/.test(String(id))) return null;
  return { ref: ref('product', String(id)), text: resultText(data) };
}

function toResults(items, limit) {
  const out = [];
  for (const item of items) {
    const entry = toResult(item);
    if (entry) out.push(entry);
    if (limit > 0 && out.length >= limit) break;
  }
  return out;
}

function recallLimit(options) {
  const value = Number(options?.recallLimit);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

function searchFailure(started, message) {
  return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message } };
}

async function searchProducts(query, options, ctx) {
  const started = Date.now();
  const keyword = String(query ?? '').trim();
  if (!keyword) return searchFailure(started, '查询不能为空');
  try {
    const limit = recallLimit(options);
    const schema = await actorSchema(ctx);
    const input = buildSearchInput(schema, keyword, limit || undefined);
    const items = await callActor(input, ctx);
    return { ok: true, latencyMs: Date.now() - started, results: toResults(items, limit) };
  } catch (error) {
    return searchFailure(started, error?.message || '搜索失败');
  }
}

export const engine = {
  id: 'gateway.search:coupang-korea-studio-001-d6997213',
  group: 'gateway.search',
  name: 'coupang-korea-studio-001-d6997213',
  displayName: 'Coupang Korea 商品搜索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['무선 이어폰', '단백질 쉐이크', '선크림']
  }],
  runtime: {
    kind: 'search',
    search: searchProducts
  }
};
