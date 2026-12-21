const ADAPTER_ID = 'tilla-market-data-on-one-clock-95b03d97';
const CATALOG_TOOL = 'tilla_markets';
const LATEST_TOOL = 'tilla_latest';
const SEARCH_ID = `gateway.search:${ADAPTER_ID}`;
const KINDS = new Set(['coins', 'stocks', 'futures']);
const ID_KEYS = ['id', 'market', 'symbol', 'slug', 'code', 'market_id', 'marketId'];
const NAME_KEYS = ['name', 'title', 'label', 'display_name', 'displayName'];
const CATEGORY_KEYS = ['category', 'asset_class', 'assetClass', 'type', 'group', 'kind'];
const BAR_KEYS = ['bars', 'data', 'results', 'rows', 'items'];
const BAR_FIELDS = ['timestamp', 'time', 'ts', 'open', 'high', 'low', 'close', 'value', 'price'];
const AUTH_RE = /(api.?key|unauthor|forbidden|401|402|403|auth|credential|token)/i;
const MARKET_RE = /^market=(.+)$/;
const QUOTE_RE = /^quote=([^:]+):(.+)$/;
const SERIES_RE = /^series=(.+)$/;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function isObject(value) {
  return Boolean(value) && typeof value === 'object';
}

function resultText(res) {
  const parts = [];
  const content = Array.isArray(res?.content) ? res.content : [];
  for (const item of content) {
    if (typeof item?.text === 'string') parts.push(item.text);
  }
  if (typeof res?.error === 'string') parts.push(res.error);
  return parts.join(' ').trim();
}

async function rawCall(tool, args, ctx) {
  try {
    return await ctx.mcp.call(tool, args);
  } catch (error) {
    throw fail('UPSTREAM_ERROR', `调用 ${tool} 失败: ${error?.message || error}`);
  }
}

function toolError(tool, res, auth) {
  const message = resultText(res) || '上游工具返回错误';
  if (auth && AUTH_RE.test(message)) {
    return fail('OBJECT_AUTH_REQUIRED', '需要有效的 TILLA API Key（请配置 TILLA_API_KEY）');
  }
  return fail('UPSTREAM_ERROR', `上游 ${tool} 返回错误: ${message}`);
}

function payloadOf(res, tool) {
  if (res && res.structuredContent != null) return res.structuredContent;
  const text = resultText(res);
  if (!text) throw fail('UPSTREAM_ERROR', `上游 ${tool} 未返回内容`);
  try {
    return JSON.parse(text);
  } catch {
    throw fail('UPSTREAM_ERROR', `上游 ${tool} 返回了非 JSON 内容`);
  }
}

async function callJson(tool, args, ctx, auth) {
  const res = await rawCall(tool, args, ctx);
  if (res?.isError) throw toolError(tool, res, auth);
  return payloadOf(res, tool);
}

function pickString(obj, keys) {
  for (const key of keys) {
    const value = obj?.[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return '';
}

function marketId(record) {
  return pickString(record, ID_KEYS);
}

function hasMarketId(record) {
  return Boolean(isObject(record) && marketId(record));
}

function findCatalog(payload) {
  const queue = [payload];
  for (let index = 0; index < queue.length && index < 5000; index++) {
    const value = queue[index];
    if (Array.isArray(value)) {
      if (value.some(hasMarketId)) return value;
      continue;
    }
    if (isObject(value)) queue.push(...Object.values(value));
  }
  return null;
}

function listOf(raw) {
  if (Array.isArray(raw)) return raw;
  if (isObject(raw)) return Object.values(raw);
  return [];
}

function relatedIds(record) {
  const raw = record.related ?? record.related_markets ?? record.relatedMarkets ?? record.relations;
  const list = listOf(raw);
  const out = [];
  for (const item of list) {
    const id = typeof item === 'string' ? item.trim() : marketId(item);
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}

function normalizeMarket(record) {
  const id = marketId(record);
  return {
    id,
    name: pickString(record, NAME_KEYS) || id,
    category: pickString(record, CATEGORY_KEYS),
    related: relatedIds(record),
    raw: record
  };
}

async function catalog(ctx) {
  const payload = await callJson(CATALOG_TOOL, {}, ctx, false);
  const items = findCatalog(payload);
  if (!items) throw fail('UPSTREAM_ERROR', '市场目录响应中缺少市场数组');
  return items.filter(hasMarketId).map(normalizeMarket);
}

async function findMarket(id, ctx) {
  const items = await catalog(ctx);
  const lowered = id.toLowerCase();
  const hit = items.find((item) => item.id === id) || items.find((item) => item.id.toLowerCase() === lowered);
  if (!hit) throw fail('OBJECT_NOT_FOUND', `未找到市场 ${id}`);
  return hit;
}

function marketLinks(data) {
  const links = {};
  for (const related of data.related) {
    if (!related || related === data.id) continue;
    const key = `related_${related.replace(/[^A-Za-z0-9_]+/g, '_')}`;
    links[key] = {
      ref: `${ADAPTER_ID}@market=${related}`,
      text: `关联市场 ${related}`
    };
  }
  return links;
}

async function resolveMarket(id, ctx) {
  const key = id.trim();
  if (!key || key.length > 80) throw fail('OBJECT_INVALID_REF', '无效的市场标识');
  const data = await findMarket(key, ctx);
  const links = marketLinks(data);
  return Object.keys(links).length ? { type: 'market', data, links } : { type: 'market', data };
}

function barFromList(payload) {
  for (const key of BAR_KEYS) {
    if (Array.isArray(payload[key])) return payload[key][0] || null;
  }
  return undefined;
}

function hasBarFields(value) {
  return isObject(value) && BAR_FIELDS.some((key) => value[key] !== undefined);
}

function firstBar(payload) {
  if (Array.isArray(payload)) return payload[0] || null;
  if (!isObject(payload)) return null;
  const listed = barFromList(payload);
  if (listed !== undefined) return listed;
  if (isObject(payload.bar)) return payload.bar;
  return hasBarFields(payload) ? payload : null;
}

async function resolveQuote(kind, market, ctx) {
  if (!KINDS.has(kind)) throw fail('OBJECT_INVALID_REF', '不支持的报价类别');
  const symbol = market.trim();
  if (!symbol || symbol.length > 80) throw fail('OBJECT_INVALID_REF', '无效的市场符号');
  const payload = await callJson(LATEST_TOOL, { markets: symbol, kind }, ctx, true);
  const bar = firstBar(payload);
  if (!bar) throw fail('OBJECT_NOT_FOUND', `未返回 ${symbol} 的最新报价`);
  return { type: 'quote', data: { market: symbol, kind, bar, raw: payload } };
}

async function resolveSeries(id, ctx) {
  const key = id.trim();
  if (!key || key.length > 120) throw fail('OBJECT_INVALID_REF', '无效的序列标识');
  const payload = await callJson(LATEST_TOOL, { series: key }, ctx, true);
  const bar = firstBar(payload);
  if (!bar) throw fail('OBJECT_NOT_FOUND', `未返回序列 ${key} 的最新值`);
  return { type: 'series', data: { series: key, bar, raw: payload } };
}

export async function resolve(address, _meta, ctx) {
  const text = String(address ?? '');
  const marketMatch = MARKET_RE.exec(text);
  if (marketMatch) return resolveMarket(marketMatch[1], ctx);
  const seriesMatch = SERIES_RE.exec(text);
  if (seriesMatch) return resolveSeries(seriesMatch[1], ctx);
  const quoteMatch = QUOTE_RE.exec(text);
  if (quoteMatch) return resolveQuote(quoteMatch[1], quoteMatch[2], ctx);
  throw fail('OBJECT_INVALID_REF', `未知地址: ${text}`);
}

function limitOf(options) {
  const value = Number(options?.recallLimit);
  if (!Number.isFinite(value) || value <= 0) return 10;
  return Math.min(50, Math.floor(value));
}

function isExact(id, name, query) {
  return id === query || name === query;
}

function isPrefix(id, name, query) {
  return id.startsWith(query) || name.startsWith(query);
}

function isSubstring(id, name, query) {
  return id.includes(query) || name.includes(query);
}

function scoreMarket(market, tokens, query) {
  const id = market.id.toLowerCase();
  const name = market.name.toLowerCase();
  const haystack = `${id} ${name} ${market.category.toLowerCase()} ${market.related.join(' ').toLowerCase()}`;
  if (!tokens.every((token) => haystack.includes(token))) return 0;
  if (isExact(id, name, query)) return 100;
  if (isPrefix(id, name, query)) return 80;
  if (isSubstring(id, name, query)) return 60;
  return 30;
}

function compareRanked(a, b) {
  return b.score - a.score || a.market.id.localeCompare(b.market.id);
}

function resultOf(entry) {
  const market = entry.market;
  const name = market.name === market.id ? '' : market.name;
  const category = market.category ? `分类 ${market.category}` : '';
  const text = `TILLA 市场 ${market.id}${name ? ` · ${name}` : ''}${category ? ` · ${category}` : ''}`
    .replace(/\s+/g, ' ')
    .trim();
  return {
    ref: `${ADAPTER_ID}@market=${market.id}`,
    text
  };
}

async function search(query, options, ctx) {
  const started = Date.now();
  try {
    const normalized = String(query ?? '').trim().toLowerCase();
    if (!normalized) return { ok: true, latencyMs: Date.now() - started, results: [] };
    const markets = await catalog(ctx);
    const tokens = normalized.split(/\s+/).filter(Boolean);
    const limit = limitOf(options);
    const ranked = markets
      .map((market) => ({ market, score: scoreMarket(market, tokens, normalized) }))
      .filter((entry) => entry.score > 0)
      .sort(compareRanked)
      .slice(0, limit);
    return {
      ok: true,
      latencyMs: Date.now() - started,
      results: ranked.map(resultOf)
    };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: {
        kind: 'api',
        message: error?.message || '搜索失败'
      }
    };
  }
}

export const engine = {
  id: SEARCH_ID,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'TILLA 市场目录',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['bitcoin', 'NVDA', 'ethereum']
    }
  ],
  runtime: {
    kind: 'search',
    search
  }
};
