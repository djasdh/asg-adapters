const ADAPTER = 'unofficial-kroger-38744d40';

const STORE_ID_KEYS = ['locationId', 'location_id', 'storeId', 'store_id', 'id'];
const STORE_ZIP_KEYS = ['zip', 'zipCode', 'zip_code', 'postalCode', 'postal_code'];
const STORE_CHAIN_KEYS = ['chain', 'chainName', 'chain_name', 'banner'];
const UPC_KEYS = ['upc', 'UPC', 'productId', 'product_id'];
const DESC_KEYS = ['description', 'name', 'title'];
const LIST_KEYS = ['stores', 'items', 'results', 'locations', 'products', 'data'];

function fail(message, code) {
  const err = new Error(message);
  if (code) err.code = code;
  return err;
}

function pick(obj, keys) {
  if (!obj || typeof obj !== 'object') return undefined;
  for (const key of keys) {
    const value = obj[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function textOf(result) {
  return (result?.content ?? []).map((c) => c?.text ?? '').join(' ').trim();
}

function isAuthError(result) {
  if (!result?.isError) return false;
  return /401|unauthor|sign.?in|login|not connected|oauth|token/i.test(textOf(result));
}

function payloadOf(result) {
  if (result && result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = textOf(result);
  if (!text) throw new Error('上游响应为空');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游响应不是可解析的 JSON');
  }
}

async function callTool(ctx, tool, args) {
  const result = await ctx.mcp.call(tool, args);
  if (!result) throw new Error('上游无响应');
  if (result.isError) {
    const message = textOf(result) || '上游返回错误';
    throw fail(`上游调用失败：${message}`, isAuthError(result) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR');
  }
  return payloadOf(result);
}

function toList(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return null;
  for (const key of LIST_KEYS) {
    if (Array.isArray(data[key])) return data[key];
  }
  if (data.data && typeof data.data === 'object') return toList(data.data);
  return null;
}

function flattenProducts(list) {
  if (!Array.isArray(list)) return [];
  const nested = list.some((x) => x && (Array.isArray(x.products) || Array.isArray(x.items)));
  if (!nested) return list.filter((x) => x && typeof x === 'object');
  const out = [];
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    if (Array.isArray(entry.products)) out.push(...entry.products);
    else if (Array.isArray(entry.items)) out.push(...entry.items);
    else out.push(entry);
  }
  return out.filter((x) => x && typeof x === 'object');
}

function parseParams(value) {
  const params = {};
  for (const part of String(value).split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const key = part.slice(0, idx);
    try {
      params[key] = decodeURIComponent(part.slice(idx + 1));
    } catch {
      throw fail('地址编码无效', 'OBJECT_INVALID_REF');
    }
  }
  return params;
}

function storeRef(id, zip, chain) {
  let value = `id=${encodeURIComponent(String(id))};zip=${encodeURIComponent(String(zip))}`;
  if (chain) value += `;chain=${encodeURIComponent(String(chain))}`;
  return `${ADAPTER}@store=${value}`;
}

function productRef(upc, term) {
  return `${ADAPTER}@product=${encodeURIComponent(String(upc))};term=${encodeURIComponent(String(term))}`;
}

function parseProductRef(value) {
  const marker = ';term=';
  const idx = String(value).indexOf(marker);
  if (idx <= 0) throw fail('商品地址无效', 'OBJECT_INVALID_REF');
  try {
    return {
      upc: decodeURIComponent(value.slice(0, idx)),
      term: decodeURIComponent(value.slice(idx + marker.length)),
    };
  } catch {
    throw fail('商品地址编码无效', 'OBJECT_INVALID_REF');
  }
}

async function productsFor(ctx, term) {
  const data = await callTool(ctx, 'search_products', { terms: [term] });
  const list = toList(data);
  if (!list) throw new Error('商品响应格式无法解析');
  return flattenProducts(list);
}

function matchUpc(list, upc) {
  return list.find((item) => String(pick(item, UPC_KEYS) ?? '') === upc) ?? null;
}

async function resolvePreferredStore(ctx) {
  const data = await callTool(ctx, 'get_preferred_store', {});
  const empty = data == null || data === '' || (typeof data === 'object' && !Array.isArray(data) && Object.keys(data).length === 0);
  if (empty) throw fail('尚未设置常购门店', 'OBJECT_NOT_FOUND');
  return { type: 'store', data };
}

async function resolveStore(value, ctx) {
  if (value === 'preferred') return resolvePreferredStore(ctx);
  const params = parseParams(value);
  if (!params.id || !params.zip) throw fail('门店地址需要 id 与 zip', 'OBJECT_INVALID_REF');
  const args = { zip: params.zip };
  if (params.chain) args.chain = params.chain;
  const data = await callTool(ctx, 'find_stores', args);
  const list = toList(data);
  if (!list) throw new Error('门店响应格式无法解析');
  const found = list.find((store) => String(pick(store, STORE_ID_KEYS) ?? '') === params.id);
  if (!found) throw fail('未找到对应门店', 'OBJECT_NOT_FOUND');
  const zip = String(pick(found, STORE_ZIP_KEYS) ?? params.zip);
  const chain = pick(found, STORE_CHAIN_KEYS) ?? params.chain ?? '';
  return {
    type: 'store',
    data: { ...found, ref: storeRef(params.id, zip, chain) },
  };
}

async function resolveProduct(value, ctx) {
  const { upc, term } = parseProductRef(value);
  let item = matchUpc(await productsFor(ctx, term), upc);
  if (!item) item = matchUpc(await productsFor(ctx, upc), upc);
  if (!item) throw fail('未找到对应商品', 'OBJECT_NOT_FOUND');
  return { type: 'product', data: item };
}

export async function resolve(address, { signal, version }, ctx) {
  const match = /^(store|product)=(.+)$/.exec(String(address ?? ''));
  if (!match) throw fail('未知地址', 'OBJECT_INVALID_REF');
  if (match[1] === 'store') return resolveStore(match[2], ctx);
  return resolveProduct(match[2], ctx);
}

function productLine(item) {
  const parts = [pick(item, DESC_KEYS), pick(item, ['brand']), pick(item, ['size'])];
  return parts
    .filter((x) => x !== undefined && x !== null && String(x).trim() !== '')
    .map(String)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function productResults(list, term) {
  const results = [];
  for (const item of list) {
    const upc = String(pick(item, UPC_KEYS) ?? '').trim();
    if (!upc) continue;
    results.push({ ref: productRef(upc, term), text: productLine(item) || upc });
  }
  return results;
}

async function searchProducts(query, options, ctx) {
  const started = Date.now();
  const q = String(query ?? '').trim();
  if (!q) return { ok: false, latencyMs: 0, error: { kind: 'api', message: '查询不能为空' } };
  try {
    const list = await productsFor(ctx, q);
    let results = productResults(list, q);
    const limit = Number(options?.recallLimit);
    if (Number.isFinite(limit) && limit > 0) results = results.slice(0, limit);
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: err?.message || '商品搜索失败' },
    };
  }
}

export const engine = {
  id: 'gateway.search:unofficial-kroger-38744d40',
  group: 'gateway.search',
  name: 'unofficial_kroger_38744d40',
  displayName: 'Kroger 商品搜索',
  capabilities: () => [
    { category: 'general', requiresQuery: true, examples: ['milk', 'organic bananas', 'whole wheat bread'] },
  ],
  runtime: {
    kind: 'search',
    search(query, options, ctx) {
      return searchProducts(query, options, ctx);
    },
  },
};
