const ADAPTER_ID = 'skalp-8c4b9f3c';
const PRODUCT_PAGE = 100;
const ORDER_PAGE = 100;
const STORE_FIELDS = ['id', 'name', 'slug', 'currency', 'url'];
const RESOLVERS = { product: fetchProduct, order: fetchOrder, coupon: fetchCoupon };

function codedError(message, code) {
  return Object.assign(new Error(message), { code });
}

function invalidRef(message = '无法解析的 Skalp 地址') {
  return codedError(message, 'OBJECT_INVALID_REF');
}

function errorMessage(error) {
  return error instanceof Error && error.message ? error.message : String(error || '未知错误');
}

function parseText(text) {
  if (typeof text !== 'string' || text.trim() === '') return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function resultPayload(result) {
  if (result && result.structuredContent != null) return result.structuredContent;
  const blocks = Array.isArray(result?.content) ? result.content : [];
  const block = blocks.find((item) => item && typeof item.text === 'string');
  return block ? parseText(block.text) : null;
}

function payloadMessage(payload, fallback) {
  if (typeof payload === 'string' && payload.trim()) return payload.trim().slice(0, 500);
  if (payload && typeof payload === 'object') {
    const value = payload.message ?? payload.error?.message ?? payload.error ?? payload.code;
    if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 500);
  }
  return fallback;
}

function classifyUpstream(message) {
  if (/(^|\D)(401|403)(\D|$)|unauthori[sz]ed|forbidden|invalid api key|missing api key|authentication required/i.test(message)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/(^|\D)404(\D|$)|not[ _-]?found|does not exist|no such/i.test(message)) {
    return 'OBJECT_NOT_FOUND';
  }
  return 'UPSTREAM_ERROR';
}

function mcpFailure(result) {
  const payload = result ? resultPayload(result) : null;
  const message = payloadMessage(payload, 'Skalp 上游工具返回错误');
  return codedError(message, classifyUpstream(message));
}

async function callTool(ctx, tool, args) {
  const result = await ctx.mcp.call(tool, args);
  if (!result || result.isError) throw mcpFailure(result);
  const payload = resultPayload(result);
  if (payload == null) throw codedError('Skalp 上游返回空结果', 'UPSTREAM_ERROR');
  return payload;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function requireRecord(value, label) {
  if (!isRecord(value)) throw codedError(`${label} 响应格式异常`, 'UPSTREAM_ERROR');
  return value;
}

function requireStringFields(value, label, fields) {
  const record = requireRecord(value, label);
  for (const field of fields) {
    if (typeof record[field] !== 'string' || record[field] === '') {
      throw codedError(`${label} 响应缺少字段 ${field}`, 'UPSTREAM_ERROR');
    }
  }
  return record;
}

function pickStore(store) {
  const data = {};
  for (const key of STORE_FIELDS) {
    if (store[key] !== undefined) data[key] = store[key];
  }
  return data;
}

async function fetchStore(ctx) {
  const payload = requireRecord(await callTool(ctx, 'get_me', {}), 'me');
  const store = requireStringFields(payload.store, 'store', ['id', 'name', 'slug', 'currency']);
  return pickStore(store);
}

async function fetchProduct(idOrSlug, ctx) {
  const data = await callTool(ctx, 'get_product', { idOrSlug });
  return { type: 'product', data: requireStringFields(data, 'product', ['id', 'name']) };
}

function productLink(order) {
  if (typeof order.productId !== 'string' || order.productId === '') return null;
  const text = typeof order.productName === 'string' && order.productName ? order.productName : order.productId;
  return {
    ref: `${ADAPTER_ID}@product=${encodeURIComponent(order.productId)}`,
    text: oneLine(text),
  };
}

async function fetchOrder(id, ctx) {
  const data = await callTool(ctx, 'get_order', { id });
  const order = requireStringFields(data, 'order', ['id', 'orderNumber', 'status']);
  const result = { type: 'order', data: order };
  const link = productLink(order);
  if (link) result.links = { product: link };
  return result;
}

async function fetchCoupon(id, ctx) {
  const data = await callTool(ctx, 'get_coupon', { id });
  return { type: 'coupon', data: requireStringFields(data, 'coupon', ['id', 'code']) };
}

function decodeValue(raw) {
  let value;
  try {
    value = decodeURIComponent(raw);
  } catch {
    throw invalidRef('地址编码无效');
  }
  if (!value || value === '.' || value === '..' || /[\u0000-\u001f\u007f]/.test(value)) {
    throw invalidRef();
  }
  return value;
}

function parseAddress(address) {
  const match = /^(product|order|coupon|store)=([^@\s]+)$/.exec(String(address ?? ''));
  if (!match) throw invalidRef();
  const type = match[1];
  const value = decodeValue(match[2]);
  if (type === 'store' && value !== 'current') throw invalidRef('店铺地址仅支持 store=current');
  return { type, value };
}

export async function resolve(address, context, ctx) {
  const parsed = parseAddress(address);
  if (parsed.type === 'store') return { type: 'store', data: await fetchStore(ctx) };
  const resolver = RESOLVERS[parsed.type];
  if (!resolver) throw invalidRef();
  return resolver(parsed.value, ctx);
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function textParts(parts) {
  return parts.map(oneLine).filter(Boolean).join(' | ');
}

function flatten(values) {
  const out = [];
  for (const value of values) {
    if (typeof value === 'string' || typeof value === 'number') out.push(String(value));
    else if (Array.isArray(value)) out.push(...flatten(value));
    else if (isRecord(value)) out.push(...flatten(Object.values(value)));
  }
  return out;
}

function candidate(type, id, text, fields) {
  return {
    ref: `${ADAPTER_ID}@${type}=${encodeURIComponent(id)}`,
    text: textParts(text),
    haystack: flatten(fields).map(oneLine).join(' ').toLowerCase(),
  };
}

function productCandidate(product) {
  if (!isRecord(product) || typeof product.id !== 'string' || !product.id) return null;
  const price = product.price != null ? `${product.price} ${product.currency ?? ''}` : '';
  return candidate(
    'product',
    product.id,
    ['[商品]', product.name ?? product.slug ?? product.id, product.status, price, product.id],
    [product.id, product.name, product.slug, product.description, product.shortDescription, product.category, product.tags, product.status],
  );
}

function orderCandidate(order) {
  if (!isRecord(order) || typeof order.id !== 'string' || !order.id) return null;
  const amount = order.amount != null ? `${order.amount} ${order.currency ?? ''}` : '';
  return candidate(
    'order',
    order.id,
    ['[订单]', order.orderNumber ?? order.id, order.status, amount, order.productName, order.buyerEmail, order.id],
    [order.id, order.orderNumber, order.status, order.productName, order.buyerEmail, order.couponCode, order.externalRef, order.metadata],
  );
}

function couponCandidate(coupon) {
  if (!isRecord(coupon) || typeof coupon.id !== 'string' || !coupon.id) return null;
  const discount = coupon.discountType === 'PERCENT'
    ? `${coupon.discountPercent ?? ''}%`
    : `${coupon.discountAmount ?? ''} ${coupon.discountType ?? ''}`;
  return candidate(
    'coupon',
    coupon.id,
    ['[优惠券]', coupon.code, discount, coupon.isActive === false ? 'inactive' : 'active', coupon.id],
    [coupon.id, coupon.code, coupon.description, coupon.discountType, coupon.productIds],
  );
}

function storeCandidate(store) {
  if (!isRecord(store) || typeof store.id !== 'string' || !store.id) return null;
  return candidate(
    'store',
    'current',
    ['[店铺]', store.name, store.slug, store.currency, store.url],
    [store.id, store.name, store.slug, store.currency, store.url],
  );
}

function listOf(payload, label) {
  if (Array.isArray(payload)) return payload;
  if (isRecord(payload) && Array.isArray(payload.data)) return payload.data;
  throw codedError(`${label} 列表响应格式异常`, 'UPSTREAM_ERROR');
}

async function loadList(ctx, tool, args, label, toCandidate) {
  const payload = await callTool(ctx, tool, args);
  return listOf(payload, label).map(toCandidate).filter(Boolean);
}

async function loadStore(ctx) {
  const item = storeCandidate(await fetchStore(ctx));
  return item ? [item] : [];
}

async function collectCandidates(ctx) {
  const settled = await Promise.allSettled([
    loadList(ctx, 'list_products', { limit: PRODUCT_PAGE, offset: 0 }, '商品', productCandidate),
    loadList(ctx, 'list_orders', { limit: ORDER_PAGE, offset: 0 }, '订单', orderCandidate),
    loadList(ctx, 'list_coupons', {}, '优惠券', couponCandidate),
  ]);
  const groups = settled.filter((item) => item.status === 'fulfilled').map((item) => item.value);
  if (groups.length === 0) {
    const reason = settled.find((item) => item.status === 'rejected')?.reason;
    throw reason instanceof Error ? reason : codedError('Skalp 搜索失败', 'UPSTREAM_ERROR');
  }
  const store = await loadStore(ctx).catch(() => []);
  return [...groups.flat(), ...store];
}

function scoreCandidate(item, terms) {
  if (!terms.every((term) => item.haystack.includes(term))) return 0;
  if (item.haystack.startsWith(terms[0])) return 3;
  return item.haystack.includes(terms[0]) ? 2 : 1;
}

function recallLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 10;
  return Math.min(Math.floor(number), 50);
}

async function runSearch(query, options, ctx) {
  const normalized = oneLine(query).toLowerCase();
  if (!normalized) return [];
  const terms = normalized.split(/\s+/).filter(Boolean);
  const candidates = await collectCandidates(ctx);
  const ranked = candidates
    .map((item) => ({ ...item, score: scoreCandidate(item, terms) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score);
  return ranked
    .slice(0, recallLimit(options?.recallLimit))
    .map(({ ref, text }) => ({ ref, text }));
}

export const engine = {
  id: 'gateway.search:skalp',
  group: 'gateway.search',
  name: 'skalp',
  displayName: 'Skalp 商店',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Pro', 'SKP-', 'WELCOME'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const results = await runSearch(query, options, ctx);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: errorMessage(error) },
        };
      }
    },
  },
};
