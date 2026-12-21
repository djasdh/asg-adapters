const ADAPTER_ID = 'skins-6e27ce31';
const INVALID_REF = 'OBJECT_INVALID_REF';
const AUTH_PATTERN = /api[- ]?key|unauthor|forbidden|invalid key|missing key|\b401\b|\b403\b/i;

const NAME_KEYS = [
  'market_hash_name',
  'marketHashName',
  'name',
  'hash_name',
  'item_name'
];
const RECORD_KEYS = ['items', 'results', 'matches', 'names', 'data', 'products'];

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isStructured(value) {
  return isObject(value) || Array.isArray(value);
}

function invalidRef(message) {
  return Object.assign(new Error(message), { code: INVALID_REF });
}

function objectError(code, message) {
  return Object.assign(new Error(message), { code });
}

function cleanString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function oneLine(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

function pickText(result) {
  if (!result) return '';
  const content = Array.isArray(result.content) ? result.content : [];
  const block = content.find((entry) => {
    return entry && entry.type === 'text' && typeof entry.text === 'string';
  });
  return block ? block.text : '';
}

function parsePayloadText(text) {
  if (!text) throw objectError('OBJECT_UPSTREAM_ERROR', 'API Skins 未返回内容');
  try {
    return JSON.parse(text);
  } catch {
    throw objectError('OBJECT_UPSTREAM_ERROR', 'API Skins 返回了无法解析的非 JSON 内容');
  }
}

function upstreamError(result) {
  const message = oneLine(pickText(result)) || 'API Skins 上游调用失败';
  const code = AUTH_PATTERN.test(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR';
  return objectError(code, message);
}

function unwrap(result) {
  if (result && result.isError) throw upstreamError(result);
  const structured = result ? result.structuredContent : null;
  if (isStructured(structured)) return structured;
  return parsePayloadText(pickText(result));
}

function recordName(record) {
  if (typeof record === 'string') return cleanString(record);
  if (!isObject(record)) return '';
  for (const key of NAME_KEYS) {
    const value = cleanString(record[key]);
    if (value) return value;
  }
  return '';
}

function keyedValues(value) {
  if (!isObject(value)) return [];
  const values = Object.values(value);
  if (values.length === 0) return [];
  return values.every(isObject) ? values : [];
}

function locateRecords(value) {
  if (Array.isArray(value)) return value;
  if (!isObject(value)) return [];
  for (const key of RECORD_KEYS) {
    const nested = value[key];
    if (Array.isArray(nested)) return nested;
  }
  return keyedValues(value);
}

function keyedRecord(data, name) {
  if (!isObject(data)) return null;
  if (!Object.prototype.hasOwnProperty.call(data, name)) return null;
  const value = data[name];
  return isObject(value) ? value : null;
}

function findRecord(data, name) {
  if (recordName(data) === name) return data;
  const records = locateRecords(data);
  for (const record of records) {
    if (recordName(record) === name) {
      return isObject(record) ? record : { market_hash_name: name };
    }
  }
  return keyedRecord(data, name);
}

function decodeUriPart(raw, message) {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw invalidRef(message);
  }
}

function decodeItemName(raw) {
  const name = decodeUriPart(raw, 'market_hash_name 不是有效的 URL 编码').trim();
  if (!name) throw invalidRef('market_hash_name 不能为空');
  return name;
}

function productRef(name) {
  return `${ADAPTER_ID}@product=${encodeURIComponent(name)}`;
}

function priceRef(name) {
  return `${ADAPTER_ID}@price=${encodeURIComponent(name)}`;
}

async function resolveProduct(address, ctx) {
  const name = decodeItemName(address.slice('product='.length));
  const result = await ctx.mcp.call('skins_get_items', { items: [name] });
  const data = unwrap(result);
  const record = findRecord(data, name);
  if (!record) throw objectError('OBJECT_NOT_FOUND', `未找到饰品：${name}`);
  return {
    type: 'product',
    data: record,
    links: {
      price: { ref: priceRef(name), text: `${name} 的价格` }
    }
  };
}

async function resolvePrice(address, ctx) {
  const name = decodeItemName(address.slice('price='.length));
  const args = { items: [name] };
  const [offersResult, buyOrdersResult, salesResult] = await Promise.all([
    ctx.mcp.call('skins_get_offers', args),
    ctx.mcp.call('skins_get_buy_orders', args),
    ctx.mcp.call('skins_get_sales_summary', args)
  ]);
  return {
    type: 'price',
    data: {
      market_hash_name: name,
      offers: unwrap(offersResult),
      buy_orders: unwrap(buyOrdersResult),
      sales_summary: unwrap(salesResult)
    },
    links: {
      product: { ref: productRef(name), text: name }
    }
  };
}

function isTradePath(pathname) {
  return pathname === '/tradeoffer/new/' || pathname === '/tradeoffer/new';
}

function hasTradeCredentials(url) {
  return Boolean(url.searchParams.get('partner')) && Boolean(url.searchParams.get('token'));
}

function validateTradeUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw invalidRef('Steam 交易链接格式无效');
  }
  if (url.protocol !== 'https:') throw invalidRef('Steam 交易链接必须使用 https');
  if (url.hostname !== 'steamcommunity.com') throw invalidRef('Steam 交易链接域名无效');
  if (!isTradePath(url.pathname)) throw invalidRef('Steam 交易链接路径无效');
  if (!hasTradeCredentials(url)) throw invalidRef('Steam 交易链接缺少 partner 或 token');
  return raw;
}

function steamIdArgs(raw) {
  if (!/^\d{17}$/.test(raw)) throw invalidRef('SteamID64 必须是 17 位数字');
  return { steamid: raw };
}

function tradeUrlArgs(raw) {
  const tradeUrl = decodeUriPart(raw, 'Steam 交易链接不是有效的 URL 编码');
  return { trade_url: validateTradeUrl(tradeUrl) };
}

function parseInventoryAddress(address) {
  const raw = address.slice('inventory='.length);
  if (raw.startsWith('steamid:')) return steamIdArgs(raw.slice('steamid:'.length));
  if (raw.startsWith('tradeurl:')) return tradeUrlArgs(raw.slice('tradeurl:'.length));
  throw invalidRef('库存地址必须使用 steamid: 或 tradeurl: 前缀');
}

async function resolveInventory(address, ctx) {
  const args = parseInventoryAddress(address);
  const result = await ctx.mcp.call('skins_get_inventory', args);
  return { type: 'inventory', data: unwrap(result) };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw invalidRef('对象地址必须是字符串');
  if (address.startsWith('product=')) return resolveProduct(address, ctx);
  if (address.startsWith('price=')) return resolvePrice(address, ctx);
  if (address.startsWith('inventory=')) return resolveInventory(address, ctx);
  throw invalidRef('未知的 API Skins 对象地址');
}

function collectNames(data) {
  const names = locateRecords(data).map(recordName).filter(Boolean);
  return Array.from(new Set(names));
}

function searchLimit(options) {
  const raw = options ? Number(options.recallLimit) : NaN;
  if (!Number.isFinite(raw) || raw <= 0) return 10;
  return Math.min(Math.floor(raw), 100);
}

function failedSearch(started, message) {
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: { kind: 'api', message }
  };
}

export const engine = {
  id: 'gateway.search:skins-6e27ce31',
  group: 'gateway.search',
  name: 'skins-6e27ce31',
  displayName: 'CS2 饰品名称搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['AK-47 Redline Field-Tested', 'Karambit Doppler', 'M4A1-S Printstream']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const keyword = oneLine(query || '');
      if (!keyword) return failedSearch(started, '查询词不能为空');
      try {
        const result = await ctx.mcp.call('skins_find_items', { query: keyword });
        const names = collectNames(unwrap(result));
        const limit = searchLimit(options);
        const results = names.slice(0, limit).map((name) => ({
          ref: productRef(name),
          text: oneLine(name)
        }));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return failedSearch(started, oneLine(error && error.message ? error.message : String(error)));
      }
    }
  }
};
