const ADAPTER_ID = 'signal-brief-43f6651e';
const SYMBOL_RE = /^[A-Z0-9^][A-Z0-9.^=-]{0,19}$/;
const SENTIMENTS = new Set(['all', 'bullish', 'bearish', 'risk', 'neutral']);
const CATEGORIES = new Set([
  'all', 'finance', 'ai_tech', 'ev_auto', 'dev_sec', 'startup', 'world',
  'science', 'crypto', 'cn', 'gadgets', 'gaming', 'health', 'sports',
]);

function fail(message, code = 'UPSTREAM_ERROR') {
  return Object.assign(new Error(message), { code });
}

function contentText(result) {
  const content = result && Array.isArray(result.content) ? result.content : [];
  const item = content.find((part) => part && part.type === 'text' && typeof part.text === 'string');
  return item ? item.text : '';
}

function upstreamErrorCode(text) {
  return /(not found|no data|no result|404|不存在|未找到|无数据)/i.test(text)
    ? 'OBJECT_NOT_FOUND'
    : 'UPSTREAM_ERROR';
}

function parseToolResult(result, tool) {
  if (!result) throw fail(`${tool} 无响应`, 'UPSTREAM_ERROR');
  if (result.isError) {
    const text = contentText(result).trim() || `${tool} 调用失败`;
    throw fail(text, upstreamErrorCode(text));
  }
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = contentText(result).trim();
  if (!text) throw fail(`${tool} 返回空内容`, 'UPSTREAM_ERROR');
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw fail(`${tool} 返回无法解析的 JSON`, 'UPSTREAM_ERROR');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw fail(`${tool} 返回结构无效`, 'UPSTREAM_ERROR');
  }
  return parsed;
}

async function callTool(ctx, tool, args) {
  if (!ctx || !ctx.mcp || typeof ctx.mcp.call !== 'function') {
    throw fail('MCP 上下文不可用', 'UPSTREAM_ERROR');
  }
  const result = await ctx.mcp.call(tool, args);
  return parseToolResult(result, tool);
}

function parseChoice(raw, allowed, fallback, label) {
  if (raw === null || raw === '') return fallback;
  if (!allowed.has(raw)) throw fail(`${label} 取值无效`, 'OBJECT_INVALID_REF');
  return raw;
}

function parseLimit(raw, fallback, max) {
  if (raw === null || raw === '') return fallback;
  if (!/^\d+$/.test(raw)) throw fail('limit 必须为正整数', 'OBJECT_INVALID_REF');
  const value = Number(raw);
  if (value < 1 || value > max) throw fail(`limit 必须在 1-${max} 之间`, 'OBJECT_INVALID_REF');
  return value;
}

function parseBool(raw, label) {
  if (raw === null || raw === '') return false;
  if (raw === 'true' || raw === '1') return true;
  if (raw === 'false' || raw === '0') return false;
  throw fail(`${label} 必须为 true 或 false`, 'OBJECT_INVALID_REF');
}

function readQuery(params) {
  const query = String(params.get('query') || '').replace(/\s+/g, ' ').trim();
  if (!query) throw fail('query 不能为空', 'OBJECT_INVALID_REF');
  if (query.length > 200) throw fail('query 过长', 'OBJECT_INVALID_REF');
  return query;
}

function parseSearchNews(body) {
  const params = new URLSearchParams(body);
  const query = readQuery(params);
  const sentiment = parseChoice(params.get('sentiment'), SENTIMENTS, 'all', 'sentiment');
  const limit = parseLimit(params.get('limit'), 10, 20);
  const args = { query, limit };
  if (sentiment !== 'all') args.sentiment = sentiment;
  return { tool: 'search_signals', args };
}

function parseTopNews(body) {
  const params = new URLSearchParams(body);
  const category = parseChoice(params.get('category'), CATEGORIES, 'all', 'category');
  const limit = parseLimit(params.get('limit'), 10, 25);
  const multiSourceOnly = parseBool(params.get('multi_source_only'), 'multi_source_only');
  const args = { limit };
  if (category !== 'all') args.category = category;
  if (multiSourceOnly) args.multi_source_only = true;
  return { tool: 'get_top_signals', args };
}

function parseNewsAddress(address) {
  const body = address.slice('news='.length);
  if (body === 'top' || body.startsWith('top&')) {
    return parseTopNews(body === 'top' ? '' : body.slice(4));
  }
  if (body.startsWith('query=')) return parseSearchNews(body);
  throw fail('新闻地址需使用 news=query=<关键词> 或 news=top...', 'OBJECT_INVALID_REF');
}

function parseSymbolAddress(address, prefix) {
  if (!address.startsWith(prefix)) throw fail('未知地址', 'OBJECT_INVALID_REF');
  const raw = address.slice(prefix.length);
  if (!raw || raw.includes('&')) throw fail('标的代码地址格式无效', 'OBJECT_INVALID_REF');
  let decoded;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    throw fail('标的代码编码无效', 'OBJECT_INVALID_REF');
  }
  const symbol = decoded.trim().toUpperCase();
  if (!SYMBOL_RE.test(symbol)) throw fail('标的代码格式无效', 'OBJECT_INVALID_REF');
  return symbol;
}

function stockRef(symbol) {
  return `${ADAPTER_ID}@stock=${encodeURIComponent(symbol)}`;
}

function priceRef(symbol) {
  return `${ADAPTER_ID}@price=${encodeURIComponent(symbol)}`;
}

async function resolveNews(address, ctx) {
  const spec = parseNewsAddress(address);
  const data = await callTool(ctx, spec.tool, spec.args);
  if (!Array.isArray(data.signals)) throw fail('上游新闻响应缺少 signals', 'UPSTREAM_ERROR');
  return { type: 'news', data };
}

async function resolveStock(address, ctx) {
  const symbol = parseSymbolAddress(address, 'stock=');
  const data = await callTool(ctx, 'search_market_ticker', { query: symbol });
  const results = Array.isArray(data.results) ? data.results : [];
  const hit = results.find((row) => String((row && row.symbol) || '').toUpperCase() === symbol);
  if (!hit) throw fail(`未找到标的 ${symbol}`, 'OBJECT_NOT_FOUND');
  return {
    type: 'stock',
    data: { ...hit, symbol },
    links: {
      price: {
        ref: priceRef(symbol),
        text: `${symbol} 实时行情与技术指标`,
      },
    },
  };
}

async function resolvePrice(address, ctx) {
  const symbol = parseSymbolAddress(address, 'price=');
  const data = await callTool(ctx, 'get_asset_technicals', { symbol, include_news: false });
  const valid = data && data.ok !== false && typeof data.symbol === 'string' && Number(data.price) > 0;
  if (!valid) throw fail(`未找到标的 ${symbol} 的行情`, 'OBJECT_NOT_FOUND');
  if (data.symbol.toUpperCase() !== symbol) {
    throw fail('上游返回的标的与请求不一致', 'UPSTREAM_ERROR');
  }
  const quote = { ...data, symbol };
  delete quote.matched_news;
  delete quote.matched_news_count;
  return {
    type: 'price',
    data: quote,
    links: {
      stock: {
        ref: stockRef(symbol),
        text: `${symbol} 标的档案`,
      },
    },
  };
}

export async function resolve(address, options, ctx) {
  if (typeof address !== 'string') throw fail('地址必须是字符串', 'OBJECT_INVALID_REF');
  if (address.startsWith('news=')) return resolveNews(address, ctx);
  if (address.startsWith('stock=')) return resolveStock(address, ctx);
  if (address.startsWith('price=')) return resolvePrice(address, ctx);
  throw fail('未知地址', 'OBJECT_INVALID_REF');
}

function singleLine(parts) {
  return parts.filter(Boolean).join(' · ').replace(/\s+/g, ' ').trim();
}

function toCandidate(row) {
  const symbol = String((row && row.symbol) || '').trim().toUpperCase();
  if (!SYMBOL_RE.test(symbol)) return null;
  const text = singleLine([
    row.label ? String(row.label) : '',
    symbol,
    row.exchange ? String(row.exchange) : '',
    row.type ? String(row.type) : '',
  ]);
  return { ref: stockRef(symbol), text: text || symbol };
}

function recallSize(options) {
  const raw = Number(options && options.recallLimit);
  if (!Number.isFinite(raw) || raw <= 0) return 10;
  return Math.min(10, Math.floor(raw));
}

async function runSearch(query, options, ctx) {
  const text = String(query || '').trim();
  if (!text) {
    return { ok: false, latencyMs: 0, error: { kind: 'api', message: '查询不能为空' } };
  }
  const started = Date.now();
  try {
    const data = await callTool(ctx, 'search_market_ticker', { query: text });
    if (!Array.isArray(data.results)) throw fail('上游标的搜索响应缺少 results', 'UPSTREAM_ERROR');
    const results = data.results.slice(0, recallSize(options)).map(toCandidate).filter(Boolean);
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: String((err && err.message) || err) },
    };
  }
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'Signal Brief 标的搜索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['英伟达', 'AMD', '腾讯控股'],
  }],
  runtime: {
    kind: 'search',
    search: runSearch,
  },
};
