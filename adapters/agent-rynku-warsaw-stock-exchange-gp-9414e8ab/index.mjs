const ADAPTER_ID = 'agent-rynku-warsaw-stock-exchange-gp-9414e8ab';
const TOOL = {
  search: 'agentrynku_gpw_search_companies',
  kpis: 'agentrynku_gpw_quarterly_kpis',
  calendar: 'agentrynku_gpw_earnings_calendar',
  price: 'agentrynku_gpw_price_history',
};
const SYMBOL_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const PARAM_KEYS = {
  company: [],
  stock: ['quartersBack'],
  earnings: ['days', 'limit'],
  price: ['days', 'limit'],
};

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

function isPlain(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function textOf(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const item = content.find((entry) => entry && entry.type === 'text' && typeof entry.text === 'string')
    ?? content.find((entry) => entry && typeof entry.text === 'string');
  return item?.text ?? '';
}

function authLike(message) {
  return /unauthori[sz]ed|401|api key|bearer|oauth/i.test(message);
}

function unwrap(result) {
  if (!result) throw fail('OBJECT_UPSTREAM_ERROR', '上游没有返回结果');
  if (result.isError) {
    const message = textOf(result) || '上游工具返回错误';
    throw fail(authLike(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR', message);
  }
  if (result.structuredContent != null) return result.structuredContent;
  const text = textOf(result);
  if (!text) throw fail('OBJECT_UPSTREAM_ERROR', '上游响应缺少内容');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('OBJECT_UPSTREAM_ERROR', '上游响应不是有效 JSON');
  }
}

async function callTool(ctx, name, args) {
  if (!ctx?.mcp || typeof ctx.mcp.call !== 'function') {
    throw fail('OBJECT_UPSTREAM_ERROR', 'MCP 调用上下文不可用');
  }
  try {
    return unwrap(await ctx.mcp.call(name, args));
  } catch (error) {
    if (error?.code) throw error;
    throw fail('OBJECT_UPSTREAM_ERROR', messageOf(error));
  }
}

function rowsOf(payload) {
  if (Array.isArray(payload)) return payload;
  if (!isPlain(payload)) return [];
  for (const key of ['companies', 'results', 'items', 'data']) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  return [];
}

function symbolOf(row) {
  if (!isPlain(row)) return null;
  const raw = row.symbol ?? row.ticker ?? row.canonicalSymbol ?? row.canonical_symbol;
  if (typeof raw !== 'string') return null;
  const value = raw.trim().toUpperCase();
  return SYMBOL_RE.test(value) ? value : null;
}

function isinOf(row) {
  if (!isPlain(row) || typeof row.isin !== 'string') return null;
  return row.isin.trim().toUpperCase();
}

function matchesCompany(row, target) {
  if (symbolOf(row) === target) return true;
  return /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(target) && isinOf(row) === target;
}

function ref(type, target) {
  return `${ADAPTER_ID}@${type}=${target}`;
}

function companyLinks(symbol) {
  return {
    stock: { ref: ref('stock', symbol), text: '季度财务 KPI' },
    price: { ref: ref('price', symbol), text: '日线价格历史' },
  };
}

function stockLinks(symbol) {
  return {
    company: { ref: ref('company', symbol), text: '公司标识信息' },
    price: { ref: ref('price', symbol), text: '日线价格历史' },
  };
}

function priceLinks(symbol) {
  return {
    company: { ref: ref('company', symbol), text: '公司标识信息' },
    stock: { ref: ref('stock', symbol), text: '季度财务 KPI' },
  };
}

function normalizeSymbol(raw) {
  const value = String(raw ?? '').trim().toUpperCase();
  if (!SYMBOL_RE.test(value)) throw fail('OBJECT_INVALID_REF', '无效的股票代码或 ISIN');
  return value;
}

function normalizeEarningsTarget(raw) {
  const value = String(raw ?? '').trim();
  if (value.toLowerCase() === 'market') return 'market';
  return normalizeSymbol(value);
}

function canonicalOf(payload, fallback) {
  for (const value of [payload, payload?.company, payload?.instrument]) {
    const symbol = symbolOf(value);
    if (symbol) return symbol;
  }
  return fallback;
}

function emptyReasonOf(payload) {
  return isPlain(payload) && typeof payload.emptyReason === 'string' ? payload.emptyReason : null;
}

function withSymbol(payload, fallback) {
  const base = isPlain(payload) ? payload : { value: payload };
  return { ...base, symbol: symbolOf(base) ?? fallback };
}

function withTarget(payload, target) {
  const base = isPlain(payload) ? payload : { value: payload };
  return { ...base, target };
}

function parseParams(query, allowed) {
  const params = Object.create(null);
  for (const [key, value] of new URLSearchParams(query)) {
    if (!allowed.includes(key)) throw fail('OBJECT_INVALID_REF', `不支持的参数: ${key}`);
    params[key] = value;
  }
  return params;
}

function intParam(params, key, min, max, fallback) {
  const raw = params[key];
  if (raw === undefined) return fallback;
  if (!/^\d+$/.test(raw)) throw fail('OBJECT_INVALID_REF', `参数 ${key} 必须是整数`);
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw fail('OBJECT_INVALID_REF', `参数 ${key} 超出范围 ${min}-${max}`);
  }
  return value;
}

function parseAddress(address) {
  const raw = String(address ?? '').trim();
  const body = raw.startsWith(`${ADAPTER_ID}@`) ? raw.slice(ADAPTER_ID.length + 1) : raw;
  const match = /^(company|stock|earnings|price)=([^\s?]+)(?:\?([^\s]*))?$/.exec(body);
  if (!match) throw fail('OBJECT_INVALID_REF', '无法解析对象地址');
  const type = match[1];
  return { type, target: match[2], params: parseParams(match[3] ?? '', PARAM_KEYS[type]) };
}

async function resolveCompany(parsed, ctx) {
  const target = normalizeSymbol(parsed.target);
  const payload = await callTool(ctx, TOOL.search, { query: target, limit: 20 });
  const matches = rowsOf(payload).filter((row) => matchesCompany(row, target));
  const bySymbol = new Map();
  for (const row of matches) {
    const symbol = symbolOf(row);
    if (symbol) bySymbol.set(symbol, row);
  }
  if (bySymbol.size === 0) throw fail('OBJECT_NOT_FOUND', `未找到精确匹配的 GPW 公司: ${target}`);
  if (bySymbol.size > 1) throw fail('OBJECT_NOT_FOUND', `匹配到多个 GPW 公司: ${target}`);
  const [symbol, row] = [...bySymbol.entries()][0];
  return { type: 'company', data: row, links: companyLinks(symbol) };
}

async function resolveStock(parsed, ctx) {
  const symbol = normalizeSymbol(parsed.target);
  const quartersBack = intParam(parsed.params, 'quartersBack', 1, 20, 8);
  const payload = await callTool(ctx, TOOL.kpis, { symbol, quartersBack });
  if (emptyReasonOf(payload) === 'unknown_or_ambiguous_instrument') {
    throw fail('OBJECT_NOT_FOUND', `未找到唯一 GPW 标的: ${symbol}`);
  }
  const canonical = canonicalOf(payload, symbol);
  return { type: 'stock', data: withSymbol(payload, canonical), links: stockLinks(canonical) };
}

async function resolveEarnings(parsed, ctx) {
  const target = normalizeEarningsTarget(parsed.target);
  const days = intParam(parsed.params, 'days', 1, 90, 90);
  const limit = intParam(parsed.params, 'limit', 1, 100, 50);
  const args = { daysAhead: days, limit };
  if (target !== 'market') args.symbols = [target];
  const payload = await callTool(ctx, TOOL.calendar, args);
  return { type: 'earnings', data: withTarget(payload, target) };
}

async function resolvePrice(parsed, ctx) {
  const symbol = normalizeSymbol(parsed.target);
  const days = intParam(parsed.params, 'days', 1, 3650, 365);
  const limit = intParam(parsed.params, 'limit', 1, 500, 250);
  const payload = await callTool(ctx, TOOL.price, { symbol, days, limit });
  const reason = emptyReasonOf(payload);
  if (reason === 'unknown_or_ambiguous_instrument') {
    throw fail('OBJECT_NOT_FOUND', `未找到唯一 GPW 标的: ${symbol}`);
  }
  if (reason === 'unsupported_market') {
    throw fail('OBJECT_NOT_FOUND', '公共日线价格仅覆盖 GPW 股票，不支持该市场');
  }
  const canonical = canonicalOf(payload, symbol);
  return { type: 'price', data: withSymbol(payload, canonical), links: priceLinks(canonical) };
}

export async function resolve(address, _options, ctx) {
  const parsed = parseAddress(address);
  if (parsed.type === 'company') return resolveCompany(parsed, ctx);
  if (parsed.type === 'stock') return resolveStock(parsed, ctx);
  if (parsed.type === 'earnings') return resolveEarnings(parsed, ctx);
  return resolvePrice(parsed, ctx);
}

function recallLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 10;
  return Math.max(1, Math.min(20, Math.trunc(number)));
}

function rowToCandidate(row) {
  const symbol = symbolOf(row);
  if (!symbol) return null;
  const name = typeof row.name === 'string' ? row.name : row.companyName;
  const parts = [symbol, name, isinOf(row), typeof row.companyUrl === 'string' ? row.companyUrl : null];
  return {
    ref: ref('company', symbol),
    text: parts.filter((part) => typeof part === 'string' && part.trim()).join(' | ').replace(/\s+/g, ' '),
  };
}

const ENGINE_NAME = ADAPTER_ID;

export const engine = {
  id: `gateway.search:${ENGINE_NAME}`,
  group: 'gateway.search',
  name: ENGINE_NAME,
  displayName: 'Agent Rynku GPW 公司搜索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['KGHM', 'Dino Polska', 'PLKGHM000017'],
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const text = String(query ?? '').trim();
        if (!text) throw new Error('查询词不能为空');
        const payload = await callTool(ctx, TOOL.search, {
          query: text,
          limit: recallLimit(options?.recallLimit),
        });
        const results = rowsOf(payload).map(rowToCandidate).filter(Boolean);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: messageOf(error) },
        };
      }
    },
  },
};
