const ADAPTER_ID = 'wealthnow-8880df1b';

function upstreamError(detail) {
  const message = String(detail || '上游调用失败').trim().slice(0, 300);
  let code = 'UPSTREAM_ERROR';
  if (/401|403|unauthor|forbidden|api.?key|oauth|credential|authenticat|credit|plan|subscri/i.test(message)) {
    code = 'OBJECT_AUTH_REQUIRED';
  } else if (/404|not found|no data|unknown|invalid ticker|unrecognized|delisted/i.test(message)) {
    code = 'OBJECT_NOT_FOUND';
  }
  return Object.assign(new Error(message), { code });
}

function toolText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function decodeResult(result) {
  const structured = result?.structuredContent;
  if (structured !== undefined && structured !== null) {
    if (typeof structured !== 'string') return structured;
    try {
      return JSON.parse(structured);
    } catch {
      return structured;
    }
  }
  const text = toolText(result);
  if (!text) throw new Error('上游未返回内容');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游返回非 JSON 内容');
  }
}

async function callTool(ctx, name, args) {
  let result;
  try {
    result = await ctx.mcp.call(name, args);
  } catch (error) {
    throw upstreamError(error?.message || error?.code || String(error));
  }
  if (result?.isError) {
    throw upstreamError(toolText(result) || '上游工具返回错误');
  }
  let data;
  try {
    data = decodeResult(result);
  } catch (error) {
    throw upstreamError(error?.message || String(error));
  }
  if (!data || typeof data !== 'object') {
    throw Object.assign(new Error('上游返回空对象'), { code: 'UPSTREAM_ERROR' });
  }
  return data;
}

function parseAddress(address) {
  const match = /^(stock|crypto)=([A-Za-z0-9][A-Za-z0-9._-]{0,39})$/.exec(String(address || ''));
  if (!match) {
    throw Object.assign(new Error('未知地址'), { code: 'OBJECT_INVALID_REF' });
  }
  return { type: match[1], ticker: match[2].toUpperCase() };
}

async function readStock(ticker, ctx) {
  const raw = await callTool(ctx, 'fundamentals_price_snapshot', { ticker });
  const snapshot = raw.snapshot && typeof raw.snapshot === 'object'
    ? raw.snapshot
    : raw.data?.snapshot;
  if (!snapshot || typeof snapshot !== 'object') {
    throw Object.assign(new Error('上游未返回股票价格快照'), { code: 'UPSTREAM_ERROR' });
  }
  return { type: 'stock', data: { ticker, ...snapshot } };
}

async function readCrypto(ticker, ctx) {
  const quote = await callTool(ctx, 'crypto_quote', { ticker });
  return { type: 'crypto', data: { ticker, ...quote } };
}

export async function resolve(address, _options, ctx) {
  const { type, ticker } = parseAddress(address);
  if (type === 'stock') return readStock(ticker, ctx);
  return readCrypto(ticker, ctx);
}

function normalizeQuery(query) {
  return typeof query === 'string' ? query.replace(/\s+/g, ' ').trim() : '';
}

function searchLimit(options) {
  const value = Number(options?.recallLimit);
  return Number.isFinite(value) && value > 0 ? Math.min(Math.floor(value), 50) : 10;
}

function extractCoinRows(data, depth = 0) {
  if (Array.isArray(data)) return data;
  if (depth > 3 || !data || typeof data !== 'object') return null;
  const found = ['coins', 'results', 'items'].find((key) => Array.isArray(data[key]));
  if (found) return data[found];
  return extractCoinRows(data.data, depth + 1);
}

function oneLine(value, fallback) {
  const text = typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  const cleaned = text.replace(/\s+/g, ' ').trim();
  return cleaned || fallback;
}

function normalizeTicker(value) {
  return typeof value === 'string' ? value.trim().toUpperCase() : '';
}

function formatCandidate(row, ticker) {
  const name = oneLine(row?.name, ticker);
  const id = oneLine(row?.id, '');
  const rank = row?.market_cap_rank ?? row?.rank;
  const idText = id ? ` id=${id}` : '';
  const rankText = rank === undefined || rank === null ? '' : ` 排名 ${rank}`;
  return {
    ref: `${ADAPTER_ID}@crypto=${ticker}`,
    text: `${name} (${ticker})${idText}${rankText}`
  };
}

function toCandidate(row) {
  const ticker = normalizeTicker(row?.symbol);
  if (!/^[A-Z0-9._-]{1,40}$/.test(ticker)) return null;
  return { ticker, ...formatCandidate(row, ticker) };
}

function buildCandidates(rows, limit) {
  const seen = new Set();
  const results = [];
  for (const row of rows) {
    if (results.length >= limit) break;
    const candidate = toCandidate(row);
    if (!candidate || seen.has(candidate.ticker)) continue;
    seen.add(candidate.ticker);
    results.push({ ref: candidate.ref, text: candidate.text });
  }
  return results;
}

function failed(started, message) {
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: { kind: 'api', message: String(message || '搜索失败') }
  };
}

export const engine = {
  id: 'gateway.search:wealthnow-crypto',
  group: 'gateway.search',
  name: 'wealthnow-crypto',
  displayName: 'Wealthnow 加密货币搜索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['bitcoin', 'BTC', 'solana']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const q = normalizeQuery(query);
      if (!q) return failed(started, '查询不能为空');
      try {
        const raw = await callTool(ctx, 'crypto_market_search', { query: q });
        const rows = extractCoinRows(raw);
        if (!rows) throw new Error('搜索结果缺少 coins 列表');
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: buildCandidates(rows, searchLimit(options))
        };
      } catch (error) {
        return failed(started, error?.message);
      }
    }
  }
};
