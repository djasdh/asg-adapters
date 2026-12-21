const ADAPTER_ID = 'mcp-e02ddf8e';
const SRC_STOCKS = 'mcp_e02ddf8e_ai_theme_stocks';
const SRC_ETFS = 'mcp_e02ddf8e_high_dividend_etfs';
const STOCK_KEYS = ['stocks', 'items', 'results', 'list', 'rows'];
const ETF_KEYS = ['etfs', 'items', 'results', 'list', 'rows'];
const STOCK_TICKER_KEYS = ['ticker', 'code', 'symbol', 'stock_id', 'id'];
const STOCK_NAME_KEYS = ['name', 'stock_name', 'company', 'title'];
const ETF_CODE_KEYS = ['code', 'ticker', 'symbol', 'etf_code', 'id'];
const ETF_NAME_KEYS = ['name', 'etf_name', 'title'];

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  throw error;
}

function payloadOf(result) {
  if (result?.structuredContent != null) return result.structuredContent;
  const text = result?.content?.find?.(part => part?.type === 'text' && typeof part.text === 'string')?.text;
  if (!text) fail('上游响应缺少结构化内容');
  try {
    return JSON.parse(text);
  } catch {
    fail('上游响应不是合法 JSON');
  }
}

function isAuthError(message) {
  return /401|403|unauthor|auth|token|金鑰|登入|授權/i.test(message);
}

async function callList(ctx, source) {
  const result = await ctx.mcp.call(source, {});
  if (result?.isError) {
    const message = result?.content?.[0]?.text || '上游工具返回错误';
    fail(`上游读取失败：${message}`, isAuthError(message) ? 'OBJECT_AUTH_REQUIRED' : undefined);
  }
  return payloadOf(result);
}

function pickArray(payload, keys) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  for (const key of keys) {
    const value = payload[key];
    if (Array.isArray(value)) return value;
  }
  if (payload.data && typeof payload.data === 'object') return pickArray(payload.data, keys);
  return [];
}

function firstString(object, keys) {
  if (!object || typeof object !== 'object') return '';
  for (const key of keys) {
    const value = object[key];
    if (value != null && String(value).trim() !== '') return String(value).trim();
  }
  return '';
}

const stockTicker = item => firstString(item, STOCK_TICKER_KEYS);
const stockName = item => firstString(item, STOCK_NAME_KEYS);
const etfCode = item => firstString(item, ETF_CODE_KEYS);
const etfName = item => firstString(item, ETF_NAME_KEYS);

function fieldText(value) {
  if (value == null) return '';
  if (Array.isArray(value)) return value.map(fieldText).join(' ');
  if (typeof value === 'object') return Object.values(value).map(fieldText).join(' ');
  return String(value);
}

function sanitize(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function matchesQuery(query, fields) {
  const q = query.toLowerCase();
  return fields.some(field => {
    const text = sanitize(field).toLowerCase();
    return text !== '' && (text.includes(q) || q.includes(text));
  });
}

function stockRef(item) {
  return `${ADAPTER_ID}@stock=${encodeURIComponent(stockTicker(item))}`;
}

function etfRef(item) {
  return `${ADAPTER_ID}@etf=${encodeURIComponent(etfCode(item))}`;
}

function parseAddress(address) {
  const match = /^(stock|etf)=(.+)$/.exec(address);
  if (!match) fail('未知地址', 'OBJECT_INVALID_REF');
  let id;
  try {
    id = decodeURIComponent(match[2]).trim();
  } catch {
    fail('地址编码无效', 'OBJECT_INVALID_REF');
  }
  if (!id) fail('地址缺少标识', 'OBJECT_INVALID_REF');
  return { type: match[1], id };
}

export async function resolve(address, { signal, version }, ctx) {
  const { type, id } = parseAddress(address);
  if (type === 'stock') {
    const items = pickArray(await callList(ctx, SRC_STOCKS), STOCK_KEYS);
    const found = items.find(item => stockTicker(item) === id);
    if (!found) fail(`找不到股票 ${id}`, 'OBJECT_NOT_FOUND');
    return { type: 'stock', data: found };
  }
  const items = pickArray(await callList(ctx, SRC_ETFS), ETF_KEYS);
  const found = items.find(item => etfCode(item) === id);
  if (!found) fail(`找不到 ETF ${id}`, 'OBJECT_NOT_FOUND');
  return { type: 'etf', data: found };
}

async function stockCandidates(ctx, query) {
  try {
    const items = pickArray(await callList(ctx, SRC_STOCKS), STOCK_KEYS);
    return items
      .filter(item => matchesQuery(query, [
        stockTicker(item),
        stockName(item),
        fieldText(item.themes),
        fieldText(item.theme),
        fieldText(item.tags),
      ]))
      .map(item => ({
        ref: stockRef(item),
        text: sanitize(`${stockTicker(item)} ${stockName(item)} ${fieldText(item.themes ?? item.theme ?? '')} AI 題材股`),
      }));
  } catch {
    return null;
  }
}

async function etfCandidates(ctx, query) {
  try {
    const items = pickArray(await callList(ctx, SRC_ETFS), ETF_KEYS);
    return items
      .filter(item => matchesQuery(query, [
        etfCode(item),
        etfName(item),
        fieldText(item.tags),
        fieldText(item.category),
        fieldText(item.dividend),
        fieldText(item.dividends),
      ]))
      .map(item => ({
        ref: etfRef(item),
        text: sanitize(`${etfCode(item)} ${etfName(item)} 高股息 ETF`),
      }));
  } catch {
    return null;
  }
}

export const engine = {
  id: 'gateway.search:mcp-e02ddf8e',
  group: 'gateway.search',
  name: 'mcp-e02ddf8e',
  displayName: '台股題材與高股息',
  capabilities: () => [{ category: 'general', requiresQuery: true, examples: ['台積電', '高股息 ETF', 'AI 題材股'] }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = sanitize(query);
        if (!q) return { ok: true, latencyMs: Date.now() - started, results: [] };
        const recall = Number(options?.recallLimit);
        const limit = recall > 0 ? recall : 20;
        const [stocks, etfs] = await Promise.all([
          stockCandidates(ctx, q),
          etfCandidates(ctx, q),
        ]);
        if (stocks === null && etfs === null) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'api', message: '上游股票与 ETF 列表均读取失败' },
          };
        }
        const results = [...(stocks ?? []), ...(etfs ?? [])].slice(0, limit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || '搜索失败' },
        };
      }
    },
  },
};
