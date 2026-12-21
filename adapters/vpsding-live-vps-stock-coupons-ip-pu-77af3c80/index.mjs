const ID = 'vpsding-live-vps-stock-coupons-ip-pu-77af3c80';
const TOOL = Object.freeze({
  stock: 'search_vps_stock',
  coupon: 'get_vps_coupons'
});

const ARRAY_KEYS = ['stocks', 'coupons', 'plans', 'results', 'items', 'records', 'list', 'data'];
const NESTED_KEYS = ['data', 'result', 'results', 'payload', 'response', 'body'];

const PROVIDER_KEYS = ['provider', 'provider_name', 'providerName', 'merchant', 'merchant_name', 'vendor', 'company', 'brand', 'site', 'store'];
const PLAN_KEYS = ['plan', 'plan_name', 'planName', 'name', 'title', 'product', 'product_name', 'package', 'package_name'];
const ID_KEYS = ['id', 'plan_id', 'planId', 'sku', 'slug'];
const PRICE_KEYS = ['price', 'monthly_price', 'monthlyPrice', 'price_monthly', 'month_price', 'price_usd', 'priceUsd', 'cost', 'amount'];
const CURRENCY_KEYS = ['currency', 'currency_code', 'currencyCode'];
const REGION_KEYS = ['region', 'location', 'country', 'datacenter', 'dc', 'city'];
const ROUTE_KEYS = ['route', 'routes', 'network', 'line', 'lines', 'optimization'];
const STOCK_KEYS = ['in_stock', 'inStock', 'stock', 'stock_status', 'availability', 'available', 'status'];
const URL_KEYS = ['url', 'link', 'buy_url', 'buyUrl', 'order_url', 'orderUrl', 'website'];
const CODE_KEYS = ['code', 'coupon_code', 'couponCode', 'promo_code', 'promoCode', 'coupon', 'voucher_code'];
const TITLE_KEYS = ['title', 'description', 'desc', 'summary', 'name', 'benefit'];
const DISCOUNT_KEYS = ['discount', 'discount_text', 'discountText', 'offer', 'value', 'reward'];
const EXPIRES_KEYS = ['expires', 'expires_at', 'expiresAt', 'expiry', 'expire_at', 'valid_until', 'validUntil'];

function isRecord(value) {
  return value !== null && typeof value === 'object';
}

function display(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return '';
  }
}

function oneLine(value) {
  return display(value).replace(/\s+/g, ' ').trim();
}

function textOf(value) {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

function pick(obj, keys) {
  if (!isRecord(obj)) return undefined;
  for (const key of keys) {
    const value = obj[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function field(obj, keys) {
  return textOf(pick(obj, keys));
}

function asRecord(value) {
  if (isRecord(value) && !Array.isArray(value)) return value;
  return { value };
}

function firstArray(obj) {
  for (const key of ARRAY_KEYS) {
    if (Array.isArray(obj[key])) return obj[key];
  }
  return null;
}

function firstNested(obj) {
  for (const key of NESTED_KEYS) {
    if (isRecord(obj[key])) return obj[key];
  }
  return null;
}

function extractRows(payload) {
  let current = payload;
  for (let depth = 0; depth < 4; depth += 1) {
    if (Array.isArray(current)) return current;
    if (!isRecord(current)) return [];
    const rows = firstArray(current);
    if (rows) return rows;
    current = firstNested(current);
    if (!current) return [];
  }
  return [];
}

function parseJson(text) {
  const trimmed = String(text).trim();
  const candidates = [trimmed];
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenced) candidates.push(fenced[1].trim());
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      // 尝试下一种文本形态
    }
  }
  return undefined;
}

function textParts(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text);
}

function extractPayload(result) {
  if (result?.structuredContent !== null && result?.structuredContent !== undefined) {
    return result.structuredContent;
  }
  const texts = textParts(result);
  for (const text of texts) {
    const parsed = parseJson(text);
    if (parsed !== undefined) return parsed;
  }
  const joined = texts.join('\n').trim();
  if (joined) return { text: joined };
  throw new Error('上游未返回可解析的数据');
}

function upstreamMessage(result) {
  const parts = textParts(result).filter(Boolean);
  const message = oneLine(parts.join(' '));
  return message ? message.slice(0, 300) : 'MCP 工具返回错误';
}

async function callTool(ctx, name) {
  const result = await ctx.mcp.call(name, {});
  if (result?.isError) throw new Error(upstreamMessage(result));
  return extractPayload(result);
}

function stockKey(row) {
  const id = field(row, ID_KEYS);
  const provider = field(row, PROVIDER_KEYS);
  const plan = field(row, PLAN_KEYS);
  if (provider && id) return `${provider}:${id}`;
  if (id) return id;
  return oneLine([provider, plan].filter(Boolean).join(' - ')) || null;
}

function couponKey(row) {
  return field(row, CODE_KEYS) || field(row, ID_KEYS) || null;
}

function normalizeStock(raw) {
  const row = asRecord(raw);
  return {
    key: stockKey(row),
    provider: field(row, PROVIDER_KEYS),
    plan: field(row, PLAN_KEYS),
    price: pick(row, PRICE_KEYS) ?? null,
    currency: field(row, CURRENCY_KEYS),
    region: field(row, REGION_KEYS),
    route: field(row, ROUTE_KEYS),
    stock: pick(row, STOCK_KEYS) ?? null,
    url: field(row, URL_KEYS),
    raw: row
  };
}

function normalizeCoupon(raw) {
  const row = asRecord(raw);
  return {
    key: couponKey(row),
    code: field(row, CODE_KEYS),
    provider: field(row, PROVIDER_KEYS),
    title: field(row, TITLE_KEYS),
    discount: field(row, DISCOUNT_KEYS),
    expires: field(row, EXPIRES_KEYS),
    url: field(row, URL_KEYS),
    raw: row
  };
}

async function loadType(type, ctx) {
  const payload = await callTool(ctx, TOOL[type]);
  const rawRows = extractRows(payload);
  const normalize = type === 'stock' ? normalizeStock : normalizeCoupon;
  return { payload, rows: rawRows.map(normalize) };
}

function aliases(type, row) {
  const values = [
    row.key,
    row.provider,
    row.code,
    row.plan,
    row.title,
    field(row.raw, ID_KEYS)
  ];
  return values.map(textOf).filter(Boolean).map((value) => value.toLowerCase());
}

function matchesKey(type, row, key) {
  return aliases(type, row).includes(key.toLowerCase());
}

function notFound() {
  return Object.assign(new Error('未找到对应记录'), { code: 'OBJECT_NOT_FOUND' });
}

function invalidRef() {
  return Object.assign(new Error('未知地址'), { code: 'OBJECT_INVALID_REF' });
}

function abortError() {
  return Object.assign(new Error('请求已取消'), { code: 'REQUEST_ABORTED' });
}

function parseAddress(address) {
  const match = /^(stock|coupon)=(.+)$/.exec(String(address ?? ''));
  if (!match) throw invalidRef();
  let key;
  try {
    key = decodeURIComponent(match[2]);
  } catch {
    throw invalidRef();
  }
  if (!key.trim()) throw invalidRef();
  return { type: match[1], key: key.trim() };
}

function allData(type, loaded) {
  if (loaded.rows.length > 0) {
    return { type, data: { key: 'all', count: loaded.rows.length, items: loaded.rows } };
  }
  return { type, data: { key: 'all', count: 0, items: [], raw: loaded.payload } };
}

export async function resolve(address, { signal }, ctx) {
  if (signal?.aborted) throw abortError();
  const { type, key } = parseAddress(address);
  const loaded = await loadType(type, ctx);
  if (key.toLowerCase() === 'all') return allData(type, loaded);
  const items = loaded.rows.filter((row) => matchesKey(type, row, key));
  if (items.length === 0) throw notFound();
  return { type, data: { key, count: items.length, items } };
}

function priceLabel(row) {
  const price = display(row.price);
  if (!price) return '';
  return oneLine([row.currency, price].filter(Boolean).join(' '));
}

function stockState(value) {
  if (value === true) return '有货';
  if (value === false) return '缺货';
  return oneLine(value);
}

function stockText(row) {
  return [
    row.provider,
    row.plan,
    priceLabel(row),
    row.route,
    row.region,
    stockState(row.stock)
  ].filter(Boolean).join(' | ');
}

function couponText(row) {
  return [
    row.provider,
    row.code,
    row.title,
    row.discount,
    row.expires
  ].filter(Boolean).map(oneLine).join(' | ');
}

function resultFor(type, row) {
  if (!row.key) return null;
  const text = type === 'stock' ? stockText(row) : couponText(row);
  return {
    ref: `${ID}@${type}=${encodeURIComponent(row.key)}`,
    text: oneLine(text || row.key).slice(0, 500)
  };
}

function tokenize(query) {
  return oneLine(query).toLowerCase().split(' ').filter(Boolean);
}

function matchesQuery(type, row, tokens) {
  const haystack = JSON.stringify({ type, ...row }).toLowerCase();
  return tokens.every((token) => haystack.includes(token));
}

function limitOf(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 10;
  return Math.min(Math.floor(number), 50);
}

function collectFrom(type, rows, tokens, max, results) {
  for (const row of rows) {
    if (results.length >= max) break;
    if (!matchesQuery(type, row, tokens)) continue;
    const item = resultFor(type, row);
    if (item) results.push(item);
  }
  return results;
}

function collectResults(settled, query, limit) {
  const max = limitOf(limit);
  const tokens = tokenize(query);
  const results = [];
  const [stock, coupon] = settled;
  if (stock.status === 'fulfilled') {
    collectFrom('stock', stock.value.rows, tokens, max, results);
  }
  if (coupon.status === 'fulfilled' && results.length < max) {
    collectFrom('coupon', coupon.value.rows, tokens, max, results);
  }
  return results;
}

function failure(message, started) {
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: { kind: 'api', message: oneLine(message) || '上游读取失败' }
  };
}

function errorSummary(settled) {
  const messages = [];
  for (const entry of settled) {
    if (entry.status === 'rejected') {
      messages.push(entry.reason?.message ?? String(entry.reason));
    }
  }
  return oneLine(messages.join('；')) || '上游读取失败';
}

export const engine = {
  id: `gateway.search:${ID}`,
  group: 'gateway.search',
  name: 'vpsding',
  displayName: 'VPSding 实时库存与优惠码',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['搬瓦工 CN2 GIA 有货', 'DMIT 优惠码']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      if (options?.signal?.aborted) return failure('请求已取消', started);
      const settled = await Promise.allSettled([
        loadType('stock', ctx),
        loadType('coupon', ctx)
      ]);
      if (options?.signal?.aborted) return failure('请求已取消', started);
      const anyOk = settled.some((entry) => entry.status === 'fulfilled');
      if (!anyOk) return failure(errorSummary(settled), started);
      const results = collectResults(settled, query, options?.recallLimit);
      return { ok: true, latencyMs: Date.now() - started, results };
    }
  }
};
