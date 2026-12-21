const ADAPTER_ID = 'io-github-sebastianbo-financial-data-7494431b';
const TICKER_RE = /^[A-Za-z][A-Za-z0-9.-]{0,9}$/;
const ACCESSION_RE = /^[A-Za-z0-9][A-Za-z0-9-]{2,39}$/;

function fail(code, message) {
  const err = new Error(message);
  err.code = code;
  throw err;
}

function textOf(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function isAuthFailure(message) {
  return /401|403|unauthori[sz]ed|api[\s_-]?key|forbidden|invalid key|missing key/i.test(message);
}

function readUpstream(result) {
  if (result?.isError) {
    const message = textOf(result) || '上游返回错误';
    fail(isAuthFailure(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR', message);
  }
  if (result?.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = textOf(result);
  if (!text) fail('OBJECT_UPSTREAM_ERROR', '上游返回空响应');
  try {
    return JSON.parse(text);
  } catch {
    fail('OBJECT_UPSTREAM_ERROR', '上游响应不是合法 JSON');
  }
}

function normalizeTicker(raw) {
  const ticker = String(raw || '').trim().toUpperCase();
  if (!TICKER_RE.test(ticker)) fail('OBJECT_INVALID_REF', '无效的股票代码');
  return ticker;
}

function parseFilingAddress(address) {
  const match = /^filing=([^/?#]+)(?:\/([^/?#]+))?$/.exec(address);
  if (!match) fail('OBJECT_INVALID_REF', '未知地址');
  const ticker = normalizeTicker(match[1]);
  if (match[2] && !ACCESSION_RE.test(match[2])) fail('OBJECT_INVALID_REF', '无效的备案编号');
  return { type: 'filing', ticker, accession: match[2] || null };
}

function parseAddress(address) {
  const stock = /^stock=([^/?#]+)$/.exec(address);
  if (stock) return { type: 'stock', ticker: normalizeTicker(stock[1]) };
  const earnings = /^earnings=([^/?#]+)$/.exec(address);
  if (earnings) return { type: 'earnings', ticker: normalizeTicker(earnings[1]) };
  return parseFilingAddress(address);
}

function unwrapData(payload) {
  if (payload === null || payload === undefined) fail('OBJECT_UPSTREAM_ERROR', '上游未返回数据');
  if (typeof payload === 'object' && !Array.isArray(payload)) {
    if (typeof payload.error === 'string' && payload.error) fail('OBJECT_UPSTREAM_ERROR', payload.error);
    if (payload.found === false || payload.exists === false) fail('OBJECT_NOT_FOUND', '未找到指定对象');
  }
  return payload;
}

function ensureFound(payload) {
  const data = unwrapData(payload);
  const isEmptyObject = typeof data === 'object' && !Array.isArray(data) && Object.keys(data).length === 0;
  if (Array.isArray(data) && data.length === 0) fail('OBJECT_NOT_FOUND', '未找到指定对象');
  if (isEmptyObject) fail('OBJECT_NOT_FOUND', '未找到指定对象');
  return data;
}

function pickRows(payload) {
  if (Array.isArray(payload)) return payload;
  const keys = ['filings', 'results', 'items', 'data'];
  for (const key of keys) {
    if (Array.isArray(payload?.[key])) return payload[key];
  }
  return null;
}

function rowAccession(row) {
  const value = row?.accessionNumber ?? row?.accession_number ?? row?.accession ?? row?.id;
  return typeof value === 'string' ? value : null;
}

function rowText(row) {
  const form = row?.form ?? row?.formType ?? row?.form_type ?? row?.type;
  const date = row?.filingDate ?? row?.filing_date ?? row?.filedAt ?? row?.date;
  const parts = [form, date, row?.title || row?.description].filter(Boolean).map(String);
  return parts.join(' · ');
}

function toFilingRecord(row, ticker) {
  const accession = rowAccession(row);
  if (!accession || !ACCESSION_RE.test(accession)) return null;
  const text = rowText(row) || accession;
  return {
    ref: `${ADAPTER_ID}@filing=${ticker}/${accession}`,
    text: text.replace(/\s+/g, ' ').slice(0, 300),
  };
}

function buildFilingData(rows, req) {
  const matched = req.accession
    ? rows.filter((row) => rowAccession(row) === req.accession)
    : rows;
  if (req.accession && matched.length === 0) fail('OBJECT_NOT_FOUND', '未找到该备案');
  const items = matched.map((row) => toFilingRecord(row, req.ticker)).filter(Boolean);
  if (items.length === 0) fail('OBJECT_NOT_FOUND', '未找到可用的 SEC 备案');
  return { items };
}

async function resolveFiling(req, ctx) {
  const result = await ctx.mcp.call('get_filings', { ticker: req.ticker });
  const payload = readUpstream(result);
  const rows = pickRows(payload);
  if (!rows) fail('OBJECT_UPSTREAM_ERROR', '无法识别上游客报列表');
  return { type: 'filing', data: buildFilingData(rows, req) };
}

export async function resolve(address, { signal, version }, ctx) {
  const req = parseAddress(address);
  if (req.type === 'filing') return resolveFiling(req, ctx);
  const tool = req.type === 'stock' ? 'get_stock' : 'get_earnings';
  const result = await ctx.mcp.call(tool, { ticker: req.ticker });
  const data = ensureFound(readUpstream(result));
  return { type: req.type, data };
}

function collectCandidates(payload) {
  if (Array.isArray(payload)) return payload;
  const keys = ['stocks', 'results', 'items', 'data'];
  for (const key of keys) {
    if (Array.isArray(payload?.[key])) return payload[key];
  }
  return null;
}

function candidateTicker(row) {
  const value = row?.symbol ?? row?.ticker ?? row?.code;
  return typeof value === 'string' ? value.trim().toUpperCase() : '';
}

function uniqueTicker(row, seen) {
  const ticker = candidateTicker(row);
  if (!TICKER_RE.test(ticker) || seen.has(ticker)) return '';
  seen.add(ticker);
  return ticker;
}

function candidateLine(row, ticker) {
  const name = row?.name ?? row?.companyName ?? row?.company_name ?? row?.title;
  const exchange = row?.exchange ?? row?.market;
  const details = [name, exchange]
    .filter((value) => typeof value === 'string' && value.trim())
    .map((value) => value.trim());
  return [ticker, ...details].join(' ').replace(/\s+/g, ' ').slice(0, 300);
}

function candidateLimit(recallLimit) {
  if (!Number.isFinite(recallLimit) || recallLimit <= 0) return 10;
  return Math.min(Math.floor(recallLimit), 50);
}

function buildCandidates(payload, recallLimit) {
  const rows = collectCandidates(payload);
  if (!rows) fail('SEARCH_UPSTREAM_ERROR', '无法识别上游搜索结果');
  const limit = candidateLimit(recallLimit);
  const seen = new Set();
  const results = [];
  for (const row of rows) {
    const ticker = uniqueTicker(row, seen);
    if (!ticker) continue;
    results.push({
      ref: `${ADAPTER_ID}@stock=${ticker}`,
      text: candidateLine(row, ticker),
    });
    if (results.length >= limit) break;
  }
  if (results.length === 0) fail('SEARCH_EMPTY', '上游未返回可用的股票候选');
  return results;
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'Lician 美股标的搜索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['AAPL', 'Apple', 'NVDA'],
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const q = typeof query === 'string' ? query.trim() : '';
      if (!q) {
        return { ok: false, latencyMs: 0, error: { kind: 'api', message: '查询词不能为空' } };
      }
      try {
        const result = await ctx.mcp.call('search_stocks', { query: q });
        const payload = readUpstream(result);
        const results = buildCandidates(payload, options?.recallLimit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: err?.message || '搜索失败' },
        };
      }
    },
  },
};
