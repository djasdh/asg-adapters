const ADAPTER = 'alert-invest-stock-screener-fa1fe31a';
const TOOLS = {
  rankings: 'list_rankings',
  top: 'get_top_stocks',
  screen: 'screen_stocks'
};
const STOCK_KEYS = ['stocks', 'topStocks', 'top_stocks', 'results', 'screenResults', 'rows', 'items', 'matches', 'companies', 'preview', 'data', 'list'];
const RANKING_KEYS = ['rankings', 'results', 'rows', 'items', 'data', 'list'];
const TICKER_FIELDS = ['ticker', 'symbol', 'stockSymbol', 'stock_symbol', 'stockTicker', 'stock_ticker', 'code'];
const TICKER_RE = /^[A-Za-z][A-Za-z0-9.\-]{0,19}$/;
const RANKING_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const FILTER_KEY_RE = /^[A-Za-z][A-Za-z0-9_]*$/;
const TEXT_FIELDS = ['name', 'company', 'companyName', 'title', 'label', 'description'];

function fail(message, code = 'OBJECT_INVALID_REF') {
  return Object.assign(new Error(message), { code });
}

function isObject(value) {
  return value !== null && typeof value === 'object';
}

function oneLine(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

function resultText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .map(item => (typeof item?.text === 'string' ? item.text : ''))
    .filter(Boolean)
    .join('\n');
}

function isAuthMessage(text) {
  return /(unauthorized|forbidden|authentication|authorization|api[ _-]?key|\b401\b|\b403\b)/i.test(text || '');
}

function parseResult(result) {
  const structured = result?.structuredContent;
  if (structured !== undefined && structured !== null) return structured;
  const text = resultText(result).trim();
  if (!text) throw fail('上游未返回内容', 'UPSTREAM_INVALID_RESPONSE');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游返回内容不是 JSON', 'UPSTREAM_INVALID_RESPONSE');
  }
}

async function callTool(ctx, name, args) {
  const result = await ctx.mcp.call(name, args);
  if (result?.isError) {
    const text = resultText(result).trim();
    const code = isAuthMessage(text) ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR';
    throw fail(text || `上游工具 ${name} 调用失败`, code);
  }
  return parseResult(result);
}

function findList(node, keys, depth = 0) {
  if (Array.isArray(node)) return node;
  if (!isObject(node) || depth > 2) return null;
  for (const key of keys) {
    if (Array.isArray(node[key])) return node[key];
  }
  const child = node.data ?? node.result;
  return isObject(child) ? findList(child, keys, depth + 1) : null;
}

function normalizeTicker(value) {
  if (typeof value !== 'string') throw fail('无效股票代码');
  const ticker = value.trim().toUpperCase();
  if (!TICKER_RE.test(ticker)) throw fail('无效股票代码');
  return ticker;
}

function normalizeRanking(value) {
  if (typeof value !== 'string') throw fail('无效排名标识');
  const id = value.trim();
  if (!RANKING_RE.test(id)) throw fail('无效排名标识');
  return id;
}

function tickerOf(row) {
  if (!isObject(row)) return null;
  for (const field of TICKER_FIELDS) {
    const value = row[field];
    if (typeof value === 'string' && TICKER_RE.test(value.trim())) return value.trim().toUpperCase();
  }
  return isObject(row.stock) ? tickerOf(row.stock) : null;
}

function stockOf(row) {
  const ticker = tickerOf(row);
  if (!ticker) return null;
  const nested = isObject(row.stock) ? row.stock : {};
  return { ...nested, ...row, ticker };
}

function stockRows(payload) {
  const list = findList(payload, STOCK_KEYS);
  if (!list) throw fail('上游响应中未找到股票列表', 'UPSTREAM_INVALID_RESPONSE');
  const stocks = [];
  for (const row of list) {
    const stock = stockOf(row);
    if (stock) stocks.push(stock);
  }
  if (stocks.length || list.length === 0) return stocks;
  throw fail('上游股票记录缺少可用代码', 'UPSTREAM_INVALID_RESPONSE');
}

function firstText(row, fields) {
  if (!isObject(row)) return '';
  for (const field of fields) {
    const value = row[field];
    if (typeof value === 'string' && value.trim()) return oneLine(value);
  }
  return '';
}

function textOf(row, fallback) {
  return firstText(row, TEXT_FIELDS) || oneLine(fallback);
}

function stockText(stock) {
  const name = firstText(stock, ['name', 'company', 'companyName', 'title', 'label']);
  return name ? `${name} (${stock.ticker})` : stock.ticker;
}

function rankingId(row) {
  if (typeof row === 'string') return RANKING_RE.test(row.trim()) ? row.trim() : null;
  if (!isObject(row)) return null;
  for (const field of ['id', 'slug', 'key']) {
    const value = row[field];
    if (typeof value === 'string' && RANKING_RE.test(value.trim())) return value.trim();
  }
  return null;
}

async function loadRankings(ctx) {
  const payload = await callTool(ctx, TOOLS.rankings, {});
  const list = findList(payload, RANKING_KEYS);
  if (!list) throw fail('上游响应中未找到排名目录', 'UPSTREAM_INVALID_RESPONSE');
  const rows = [];
  for (const row of list) {
    const id = rankingId(row);
    if (id) rows.push({ id, row });
  }
  if (!rows.length) throw fail('排名目录缺少可用标识', 'UPSTREAM_INVALID_RESPONSE');
  return rows;
}

async function getTop(ranking, ctx) {
  return stockRows(await callTool(ctx, TOOLS.top, { ranking }));
}

async function getScreen(filters, ctx) {
  return stockRows(await callTool(ctx, TOOLS.screen, filters));
}

function coerce(value) {
  if (/^-?\d+(\.\d+)?$/.test(value)) return Number(value);
  if (value === 'true') return true;
  if (value === 'false') return false;
  return value;
}

function parseFilters(raw) {
  const params = new URLSearchParams(raw);
  const filters = {};
  for (const [key, value] of params) {
    if (key === 'screen' || !FILTER_KEY_RE.test(key) || value === '') throw fail('无效的筛选条件');
    filters[key] = coerce(value);
  }
  if (Object.keys(filters).length === 0) throw fail('缺少筛选条件');
  return filters;
}

function parseCollection(address) {
  if (address === 'rankings') return { kind: 'rankings' };
  if (address.startsWith('top&ranking=')) return { kind: 'top', ranking: normalizeRanking(address.slice(12)) };
  if (address === 'screen') return { kind: 'screen', filters: {} };
  if (address.startsWith('screen&')) return { kind: 'screen', filters: parseFilters(address.slice(7)) };
  throw fail('未知集合地址');
}

function parseAddress(address) {
  let match = /^stock=(.+)$/.exec(address);
  if (match) return { type: 'stock', id: normalizeTicker(match[1]) };
  match = /^ranking=(.+)$/.exec(address);
  if (match) return { type: 'ranking', id: normalizeRanking(match[1]) };
  match = /^collection=(.+)$/.exec(address);
  if (match) return { type: 'collection', query: parseCollection(match[1]) };
  throw fail('未知地址');
}

function stockCollection(stocks) {
  return {
    type: 'collection',
    data: {
      items: stocks.map(stock => ({
        ref: `${ADAPTER}@stock=${stock.ticker}`,
        text: stockText(stock)
      }))
    }
  };
}

async function rankingCollection(ctx) {
  const rows = await loadRankings(ctx);
  return {
    type: 'collection',
    data: {
      items: rows.map(({ id, row }) => ({
        ref: `${ADAPTER}@ranking=${id}`,
        text: textOf(row, id)
      }))
    }
  };
}

async function topCollection(ranking, ctx) {
  const catalog = await loadRankings(ctx);
  if (!catalog.some(row => row.id === ranking)) throw fail('未知排名', 'OBJECT_NOT_FOUND');
  return stockCollection(await getTop(ranking, ctx));
}

async function resolveCollection(query, ctx) {
  if (query.kind === 'rankings') return rankingCollection(ctx);
  if (query.kind === 'top') return topCollection(query.ranking, ctx);
  return stockCollection(await getScreen(query.filters, ctx));
}

async function resolveRanking(id, ctx) {
  const catalog = await loadRankings(ctx);
  if (!catalog.some(row => row.id === id)) throw fail('未知排名', 'OBJECT_NOT_FOUND');
  return { type: 'ranking', data: { id, stocks: await getTop(id, ctx) } };
}

async function lookupStock(ticker, ctx) {
  let stocks = await getScreen({}, ctx);
  let found = stocks.find(stock => stock.ticker === ticker);
  if (found) return found;
  const rankings = await loadRankings(ctx);
  for (const { id } of rankings) {
    stocks = await getTop(id, ctx);
    found = stocks.find(stock => stock.ticker === ticker);
    if (found) return found;
  }
  return null;
}

export async function resolve(address, { signal, version }, ctx) {
  const target = parseAddress(address);
  if (target.type === 'stock') {
    const stock = await lookupStock(target.id, ctx);
    if (!stock) throw fail('未找到该股票', 'OBJECT_NOT_FOUND');
    return { type: 'stock', data: stock };
  }
  if (target.type === 'ranking') return resolveRanking(target.id, ctx);
  return resolveCollection(target.query, ctx);
}
