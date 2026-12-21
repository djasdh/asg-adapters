const ADAPTER = 'printful-a238cd3b';

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function invalidRef(message = '未知地址') {
  return fail('OBJECT_INVALID_REF', message);
}

function notFound(message = '对象不存在') {
  return fail('OBJECT_NOT_FOUND', message);
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function decodePart(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw invalidRef('地址编码无效');
  }
}

function positiveId(value) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value);
  if (typeof value === 'string' && /^[1-9]\d*$/.test(value)) return value;
  return null;
}

function parseResultPayload(result) {
  if (result && typeof result.structuredContent === 'object' && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const parts = Array.isArray(result?.content) ? result.content : [];
  const textPart = parts.find((part) => part && typeof part.text === 'string' && part.text.length > 0);
  if (!textPart) throw new Error('上游返回为空');
  try {
    return JSON.parse(textPart.text);
  } catch {
    throw new Error('上游返回不是有效 JSON');
  }
}

function upstreamFailure(result) {
  let info = {};
  try {
    const payload = parseResultPayload(result);
    info = isRecord(payload) && isRecord(payload.error) ? payload.error : payload;
  } catch {
    info = {};
  }
  const type = isRecord(info) ? info.type : undefined;
  const message = isRecord(info) && typeof info.message === 'string' && info.message
    ? info.message
    : '上游读取失败';
  if (type === 'auth_error' || type === 'auth_missing') {
    return fail('OBJECT_AUTH_REQUIRED', message);
  }
  if (type === 'not_found') return fail('OBJECT_NOT_FOUND', message);
  return fail('OBJECT_UPSTREAM_ERROR', message);
}

function wrapTransportError(error) {
  if (error && typeof error.code === 'string') return error;
  return fail('OBJECT_UPSTREAM_ERROR', error?.message || '上游调用失败');
}

function unwrapPayload(payload) {
  if (!isRecord(payload)) return payload;
  if (payload.truncated && Object.prototype.hasOwnProperty.call(payload, 'data')) return payload.data;
  return payload;
}

function extractResult(payload) {
  const body = unwrapPayload(payload);
  if (!isRecord(body)) throw new Error('上游响应缺少结果对象');
  if (typeof body.code === 'number' && body.code >= 400) {
    const message = typeof body.message === 'string' ? body.message : `上游返回错误码 ${body.code}`;
    throw new Error(message);
  }
  return Object.prototype.hasOwnProperty.call(body, 'result') ? body.result : body;
}

async function readResult(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    throw wrapTransportError(error);
  }
  if (result?.isError) throw upstreamFailure(result);
  return extractResult(parseResultPayload(result));
}

function parseOrderId(raw) {
  if (/^[1-9]\d*$/.test(raw)) {
    const numeric = Number(raw);
    return Number.isSafeInteger(numeric) ? numeric : raw;
  }
  if (raw.startsWith('@') && raw.length > 1 && !/\s/.test(raw)) return raw;
  throw invalidRef('订单 ID 无效');
}

function assertKnownOrderParams(params) {
  for (const key of params.keys()) {
    if (key !== 'store') throw invalidRef('未知订单参数');
  }
}

function parseStoreQuery(params) {
  const values = params.getAll('store');
  if (values.length > 1) throw invalidRef('门店参数重复');
  if (values.length === 0) return undefined;
  const storeId = positiveId(values[0]);
  if (!storeId) throw invalidRef('门店参数无效');
  return storeId;
}

function parseOrderAddress(address) {
  const match = /^order=([^?]+)(?:\?(.*))?$/.exec(address);
  if (!match) throw invalidRef();
  const id = parseOrderId(decodePart(match[1]));
  const params = new URLSearchParams(match[2] || '');
  assertKnownOrderParams(params);
  return { id, storeId: parseStoreQuery(params) };
}

function orderLinks(data) {
  const storeId = positiveId(data.store_id);
  if (!storeId) return undefined;
  return { store: { ref: `${ADAPTER}@store=${storeId}`, text: '所属门店' } };
}

async function resolveProduct(address, ctx) {
  const match = /^product=([^?&]+)$/.exec(address);
  if (!match) throw invalidRef();
  const idText = positiveId(decodePart(match[1]));
  if (!idText) throw invalidRef();
  const data = await readResult(ctx, 'printful_get_catalog_product', { id: Number(idText) });
  if (!isRecord(data)) throw notFound('商品不存在');
  return { type: 'product', data };
}

async function resolveOrder(address, ctx) {
  const { id, storeId } = parseOrderAddress(address);
  const args = storeId ? { id, x_pf_store_id: storeId } : { id };
  const data = await readResult(ctx, 'printful_get_order', args);
  if (!isRecord(data)) throw notFound('订单不存在');
  const links = orderLinks(data);
  return links ? { type: 'order', data, links } : { type: 'order', data };
}

async function resolveStore(address, ctx) {
  const match = /^store=([^?&]+)$/.exec(address);
  if (!match) throw invalidRef();
  const idText = positiveId(decodePart(match[1]));
  if (!idText) throw invalidRef();
  const stores = await readResult(ctx, 'printful_get_stores', {});
  if (!Array.isArray(stores)) throw new Error('上游门店列表格式异常');
  const matches = stores.filter((store) => isRecord(store) && positiveId(store.id) === idText);
  if (matches.length !== 1) throw notFound('门店不存在或不唯一');
  return { type: 'store', data: matches[0] };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw invalidRef();
  if (address.startsWith('product=')) return resolveProduct(address, ctx);
  if (address.startsWith('order=')) return resolveOrder(address, ctx);
  if (address.startsWith('store=')) return resolveStore(address, ctx);
  throw invalidRef();
}

function normalizeTokens(query) {
  return String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
}

function recallLimit(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return 10;
  return Math.min(50, Math.floor(numeric));
}

function oneLine(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

function productHaystack(item) {
  return [item.title, item.brand, item.model, item.type, item.description]
    .filter((value) => value !== null && value !== undefined)
    .map((value) => String(value).toLowerCase())
    .join(' ');
}

function productLabel(item) {
  const parts = [];
  if (item.title) parts.push(item.title);
  if (item.brand) parts.push(`品牌 ${item.brand}`);
  if (item.model) parts.push(`型号 ${item.model}`);
  if (item.type) parts.push(item.type);
  const title = parts.length > 0 ? parts.join(' · ') : 'Printful 商品';
  return oneLine(`${title} #${item.id}`);
}

function isProductCandidate(item) {
  return isRecord(item) && typeof item.id === 'number' && Number.isSafeInteger(item.id) && item.id > 0;
}

function matchesTokens(item, tokens) {
  const haystack = productHaystack(item);
  return tokens.every((token) => haystack.includes(token));
}

function collectMatches(items, tokens, limit) {
  const matches = [];
  for (const item of items) {
    if (matches.length >= limit) break;
    if (!isProductCandidate(item)) continue;
    if (!matchesTokens(item, tokens)) continue;
    matches.push({ ref: `${ADAPTER}@product=${item.id}`, text: productLabel(item) });
  }
  return matches;
}

export const engine = {
  id: 'gateway.search:printful-a238cd3b',
  group: 'gateway.search',
  name: 'printful-a238cd3b',
  displayName: 'Printful 商品目录',
  capabilities: () => [
    { category: 'general', requiresQuery: true, examples: ['t-shirt', 'hoodie', 'poster', 'mug'] }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const tokens = normalizeTokens(query);
        if (tokens.length === 0) throw new Error('搜索词不能为空');
        const catalog = await readResult(ctx, 'printful_list_catalog_products', {});
        if (!Array.isArray(catalog)) throw new Error('上游商品列表格式异常');
        const results = collectMatches(catalog, tokens, recallLimit(options?.recallLimit));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || '搜索失败' }
        };
      }
    }
  }
};
