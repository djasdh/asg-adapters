const ADAPTER_ID = 'fulfillbot-china-sourcing-dropshippi-3bfb8217';

const ARRAY_KEYS = [
  'items', 'results', 'records', 'articles', 'channels', 'options',
  'quotes', 'requests', 'orders', 'products', 'shipments',
  'purchaseOrders', 'purchase_orders', 'inventory', 'transactions', 'entries'
];

const COLLECTIONS = {
  request: {type: 'sourcing_request', list: 'list_requests', get: 'get_request', idKey: 'request'},
  quote: {type: 'quote', list: 'list_quotes', get: 'get_quote', idKey: 'quote'},
  purchase_order: {type: 'purchase_order', list: 'list_purchase_orders', get: 'get_purchase_order', idKey: 'purchaseOrder'},
  product: {type: 'product', list: 'list_products', get: 'get_product', idKey: 'product'},
  order: {type: 'dropshipping_order', list: 'list_orders', get: 'get_order', idKey: 'order'},
  shipment: {type: 'shipment', list: 'list_shipments', get: 'get_shipment', idKey: 'shipment'}
};

function fail(message, code = 'OBJECT_INVALID_REF') {
  return Object.assign(new Error(message), {code});
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function makeRef(path) {
  return `${ADAPTER_ID}@${path}`;
}

function classifyError(message) {
  const text = String(message || '');
  if (/not[ _-]?found|404|不存在/i.test(text)) return 'OBJECT_NOT_FOUND';
  if (/auth|unauthor|sign[ -]?in|login|credential|token|401|403|permission|forbidden|access denied/i.test(text)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  return 'UPSTREAM_ERROR';
}

function extractErrorText(result) {
  const content = result?.content;
  if (Array.isArray(content)) {
    const text = content.map((part) => part?.text || '').join(' ').trim();
    if (text) return text;
  }
  return oneLine(JSON.stringify(result?.structuredContent ?? result ?? ''));
}

function parseResult(result) {
  if (result && result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
  if (!text) throw new Error('上游未返回结构化内容或文本内容');
  try {
    return JSON.parse(text);
  } catch {
    return {text};
  }
}

async function callUpstream(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args || {});
  } catch (error) {
    const message = oneLine(error?.message || error);
    throw fail(`上游 ${tool} 调用失败：${message}`, classifyError(message));
  }
  if (result?.isError) {
    const message = oneLine(extractErrorText(result)) || `上游 ${tool} 返回错误`;
    throw fail(`上游 ${tool} 返回错误：${message}`, classifyError(message));
  }
  try {
    return parseResult(result);
  } catch (error) {
    throw fail(`解析 ${tool} 响应失败：${oneLine(error?.message || error)}`, 'UPSTREAM_ERROR');
  }
}

function arrayAt(object, keys) {
  if (!object || typeof object !== 'object') return null;
  for (const key of keys) {
    if (Array.isArray(object[key])) return object[key];
  }
  return null;
}

function extractList(payload, keys = ARRAY_KEYS) {
  if (Array.isArray(payload)) return payload;
  const direct = arrayAt(payload, keys);
  if (direct) return direct;
  if (payload && typeof payload === 'object' && payload.data !== undefined) {
    return Array.isArray(payload.data) ? payload.data : arrayAt(payload.data, keys);
  }
  return null;
}

function idOf(item, key) {
  if (typeof item === 'string') return item.trim() || null;
  if (!item || typeof item !== 'object') return null;
  for (const field of [`${key}Id`, `${key}_id`, 'id', 'uuid']) {
    const value = item[field];
    if (value === undefined || value === null) continue;
    const text = String(value).trim();
    if (text) return text;
  }
  return null;
}

function rowsFor(items, spec) {
  return items.map((item) => {
    const id = idOf(item, spec.idKey);
    if (!id) throw fail('上游列表项缺少可定位标识', 'UPSTREAM_ERROR');
    return {
      ref: makeRef(`${spec.type === 'sourcing_request' ? 'request' : spec.type === 'dropshipping_order' ? 'order' : spec.type}=${encodeURIComponent(id)}`),
      text: oneLine(JSON.stringify(item))
    };
  });
}

function helpTitle(item) {
  if (typeof item === 'string') return oneLine(item);
  if (!item || typeof item !== 'object') return '';
  return oneLine(item.title ?? item.name ?? item.heading ?? item.url ?? item.link ?? '');
}

function helpText(item) {
  if (typeof item === 'string') return oneLine(item);
  const title = helpTitle(item);
  const extra = [item.snippet, item.description, item.summary, item.url, item.link]
    .filter(Boolean)
    .map(oneLine);
  return oneLine([title, ...new Set(extra)].filter(Boolean).join(' — '));
}

function helpRows(payload) {
  const items = extractList(payload, ARRAY_KEYS);
  if (!items) throw fail('帮助中心响应缺少文章列表', 'UPSTREAM_ERROR');
  return items.map((item) => {
    const title = helpTitle(item);
    if (!title) throw fail('帮助文章缺少可检索标题', 'UPSTREAM_ERROR');
    return {
      ref: makeRef(`help?query=${encodeURIComponent(title)}`),
      text: helpText(item)
    };
  });
}

function queryValue(address, prefix, key) {
  const query = address.startsWith(prefix) ? address.slice(prefix.length) : '';
  return new URLSearchParams(query).get(key);
}

async function readOverview(ctx) {
  const data = await callUpstream(ctx, 'get_fulfillbot_overview', {});
  return {type: 'overview', data};
}

async function readShipping(address, ctx) {
  const country = oneLine(queryValue(address, 'shipping?', 'country')).toUpperCase();
  const weightRaw = oneLine(queryValue(address, 'shipping?', 'weightKg'));
  const weight = Number(weightRaw);
  if (!/^[A-Z]{2}$/.test(country)) throw fail('shipping 地址的 country 需为两位国家代码', 'OBJECT_INVALID_REF');
  if (!weightRaw || !Number.isFinite(weight) || weight <= 0) {
    throw fail('shipping 地址的 weightKg 需为正数', 'OBJECT_INVALID_REF');
  }
  const data = await callUpstream(ctx, 'estimate_shipping_options', {countryCode: country, weightKg: weight});
  return {type: 'shipping_estimate', data};
}

async function readHelp(address, ctx) {
  const query = oneLine(queryValue(address, 'help?', 'query'));
  if (!query) throw fail('help 地址缺少 query 参数', 'OBJECT_INVALID_REF');
  const payload = await callUpstream(ctx, 'search_help_center', {query});
  return {type: 'help', data: {items: helpRows(payload)}};
}

async function readInline(ctx, tool, type) {
  const payload = await callUpstream(ctx, tool, {});
  const items = extractList(payload, ARRAY_KEYS);
  if (!items) throw fail(`${tool} 响应缺少列表`, 'UPSTREAM_ERROR');
  return {type, data: {items}};
}

async function readInventory(ctx) {
  return readInline(ctx, 'list_inventory', 'inventory');
}

async function readWallet(ctx) {
  const data = await callUpstream(ctx, 'get_wallet', {});
  return {type: 'wallet', data};
}

async function readWalletLedger(ctx) {
  return readInline(ctx, 'list_wallet_ledger', 'wallet_ledger');
}

function detailAddressKey(spec) {
  if (spec.type === 'sourcing_request') return 'request';
  if (spec.type === 'dropshipping_order') return 'order';
  return spec.type;
}

async function readDetailAddress(spec, rawId, ctx) {
  let id;
  try {
    id = decodeURIComponent(rawId);
  } catch {
    throw fail('对象标识编码无效', 'OBJECT_INVALID_REF');
  }
  if (!id) throw fail('缺少对象标识', 'OBJECT_INVALID_REF');
  const data = await callUpstream(ctx, spec.get, {id});
  if (data === null || typeof data !== 'object') {
    throw fail(`上游 ${spec.get} 未返回对象`, 'UPSTREAM_ERROR');
  }
  return {type: spec.type, data};
}

async function readCollection(spec, ctx) {
  const payload = await callUpstream(ctx, spec.list, {});
  const items = extractList(payload, ARRAY_KEYS);
  if (!items) throw fail(`${spec.list} 响应缺少列表`, 'UPSTREAM_ERROR');
  return {type: spec.type, data: {items: rowsFor(items, spec)}};
}

const SPECIALS = {
  overview: readOverview,
  inventory: readInventory,
  wallet: readWallet,
  'wallet-ledger': readWalletLedger
};

async function route(address, ctx) {
  if (address.startsWith('shipping?')) return readShipping(address, ctx);
  if (address.startsWith('help?')) return readHelp(address, ctx);
  const singleton = SPECIALS[address];
  if (singleton) return singleton(ctx);
  const separator = address.indexOf('=');
  if (separator > 0) {
    const spec = COLLECTIONS[address.slice(0, separator)];
    if (spec) return readDetailAddress(spec, address.slice(separator + 1), ctx);
  }
  const collection = COLLECTIONS[address];
  if (collection) return readCollection(collection, ctx);
  throw fail(`未知地址：${address}`, 'OBJECT_INVALID_REF');
}

export async function resolve(address, options, ctx) {
  try {
    return await route(String(address || ''), ctx);
  } catch (error) {
    if (error && error.code) throw error;
    throw fail(`读取失败：${oneLine(error?.message || error)}`, 'UPSTREAM_ERROR');
  }
}

export const engine = {
  id: 'gateway.search:fulfillbot-help',
  group: 'gateway.search',
  name: 'fulfillbot-help',
  displayName: 'Fulfillbot 帮助中心',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['如何连接 Shopify 店铺', 'Fulfillbot 如何收费', '如何充值钱包']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      try {
        const text = oneLine(query);
        if (!text) throw new Error('查询不能为空');
        const payload = await callUpstream(ctx, 'search_help_center', {query: text});
        const rows = helpRows(payload);
        const requested = Number(options?.recallLimit);
        const limit = Number.isFinite(requested) && requested > 0 ? Math.min(Math.floor(requested), 50) : 10;
        return {ok: true, latencyMs: Date.now() - startedAt, results: rows.slice(0, limit)};
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: {kind: 'api', message: oneLine(error?.message || error)}
        };
      }
    }
  }
};
