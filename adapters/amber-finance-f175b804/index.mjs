const ADAPTER_ID = 'amber-finance-f175b804';
const TICKER_RE = /^[A-Z0-9.-]{1,10}$/;
const LENSES = new Set([
  'cash-machines',
  'buyback-cannibals',
  'underpriced',
  'rule-of-40',
  'hidden-dilution',
  'insider-buys',
  'material-events'
]);

function makeError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function normalizeError(error) {
  if (error && typeof error.code === 'string') return error;
  return makeError(error?.message || '上游读取失败', 'UPSTREAM_ERROR');
}

function normalizeTicker(value) {
  const ticker = String(value ?? '').trim().toUpperCase();
  return TICKER_RE.test(ticker) ? ticker : null;
}

function textOf(result) {
  if (result && result.structuredContent != null) {
    return JSON.stringify(result.structuredContent);
  }
  const content = Array.isArray(result?.content) ? result.content : [];
  const block = content.find(
    (item) => item && item.type === 'text' && typeof item.text === 'string'
  );
  return block ? block.text : '';
}

function payloadOf(result, text) {
  if (
    result &&
    result.structuredContent &&
    typeof result.structuredContent === 'object'
  ) {
    return result.structuredContent;
  }
  try {
    return JSON.parse(text);
  } catch {
    throw makeError('上游返回不是有效 JSON', 'UPSTREAM_BAD_RESPONSE');
  }
}

async function callUpstream(tool, args, ctx, signal) {
  return ctx.mcp.call(tool, args, { signal });
}

async function callJson(tool, args, ctx, signal) {
  const result = await callUpstream(tool, args, ctx, signal);
  const text = textOf(result);
  if (result?.isError) {
    throw makeError(
      text.trim() || `上游工具 ${tool} 返回错误`,
      'UPSTREAM_TOOL_ERROR'
    );
  }
  const data = payloadOf(result, text);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw makeError('上游返回格式无效', 'UPSTREAM_BAD_RESPONSE');
  }
  return data;
}

function pick(source, ...keys) {
  if (!source || typeof source !== 'object') return undefined;
  for (const key of keys) {
    const value = source[key];
    if (value !== undefined && value !== null) return value;
  }
  return undefined;
}

async function resolveCompany(token, ctx, signal) {
  const ticker = normalizeTicker(token);
  if (!ticker) {
    throw makeError('company 地址需要 1–10 位股票代码', 'OBJECT_INVALID_REF');
  }
  const result = await callUpstream('amber_get_company', { ticker }, ctx, signal);
  const text = textOf(result);
  if (result?.isError) {
    throw makeError(text.trim() || `未找到公司 ${ticker}`, 'OBJECT_NOT_FOUND');
  }
  if (!text.trim()) {
    throw makeError('上游未返回公司内容', 'UPSTREAM_BAD_RESPONSE');
  }
  return {
    type: 'company',
    data: { ticker, format: 'markdown', markdown: text },
    links: {
      filings: {
        ref: `${ADAPTER_ID}@filing=${ticker}`,
        text: `${ticker} 近期 SEC 文件差异`
      }
    }
  };
}

async function assertCompanyExists(ticker, ctx, signal) {
  const result = await callUpstream('amber_get_company', { ticker }, ctx, signal);
  if (result?.isError) {
    throw makeError(
      textOf(result).trim() || `未找到公司 ${ticker}`,
      'OBJECT_NOT_FOUND'
    );
  }
}

async function resolveFiling(token, ctx, signal) {
  const raw = token.trim();
  const isMarket = raw.toLowerCase() === 'market';
  const ticker = isMarket ? null : normalizeTicker(raw);
  if (!isMarket && !ticker) {
    throw makeError('filing 地址需要 market 或股票代码', 'OBJECT_INVALID_REF');
  }

  const args = { type: 'diffs', limit: 20 };
  if (ticker) args.ticker = ticker;

  let data;
  try {
    data = await callJson('amber_get_recent_signals', args, ctx, signal);
  } catch (error) {
    if (ticker && /unknown|not found|invalid ticker/i.test(error?.message || '')) {
      throw makeError(`未找到 ${ticker}`, 'OBJECT_NOT_FOUND');
    }
    throw error;
  }

  if (!Array.isArray(data.filing_diffs)) {
    throw makeError('上游返回缺少 filing_diffs', 'UPSTREAM_BAD_RESPONSE');
  }
  const filings = data.filing_diffs;
  if (ticker && filings.length === 0) {
    await assertCompanyExists(ticker, ctx, signal);
  }

  const scope = isMarket ? 'market' : ticker;
  const result = {
    type: 'filing',
    data: {
      scope,
      ticker,
      count: filings.length,
      filings,
      feed_url: data.feed_url ?? null
    }
  };
  if (ticker) {
    result.links = {
      company: {
        ref: `${ADAPTER_ID}@company=${ticker}`,
        text: `${ticker} 公司资料`
      }
    };
  }
  return result;
}

function parseStockTickers(token) {
  const parts = token.split(',');
  if (parts.length < 2 || parts.length > 5) {
    throw makeError(
      'stock 地址需要 2–5 个不同股票代码，以逗号分隔',
      'OBJECT_INVALID_REF'
    );
  }
  const tickers = parts.map(normalizeTicker);
  if (tickers.some((ticker) => !ticker) || new Set(tickers).size !== tickers.length) {
    throw makeError(
      'stock 地址需要 2–5 个不同股票代码，以逗号分隔',
      'OBJECT_INVALID_REF'
    );
  }
  return tickers;
}

async function resolveStock(token, ctx, signal) {
  const tickers = parseStockTickers(token);
  let data;
  try {
    data = await callJson('amber_compare_companies', { tickers }, ctx, signal);
  } catch (error) {
    if (/coverage unavailable|not found|unknown ticker/i.test(error?.message || '')) {
      throw makeError(error.message, 'OBJECT_NOT_FOUND');
    }
    throw error;
  }
  if (!Array.isArray(data.companies) || data.companies.length !== tickers.length) {
    throw makeError('上游比较结果不完整', 'UPSTREAM_BAD_RESPONSE');
  }
  return {
    type: 'stock',
    data: {
      tickers,
      compare_url: data.compare_url ?? null,
      companies: data.companies
    }
  };
}

export async function resolve(address, context, ctx) {
  const signal = context?.signal;
  try {
    if (address.startsWith('company=')) {
      return await resolveCompany(address.slice(8), ctx, signal);
    }
    if (address.startsWith('filing=')) {
      return await resolveFiling(address.slice(7), ctx, signal);
    }
    if (address.startsWith('stock=')) {
      return await resolveStock(address.slice(6), ctx, signal);
    }
    throw makeError('未知对象地址', 'OBJECT_INVALID_REF');
  } catch (error) {
    throw normalizeError(error);
  }
}

function clampLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 10;
  return Math.min(50, Math.max(1, Math.floor(number)));
}

function candidateText(company, ticker) {
  const name = String(pick(company, 'name', 'company_name') ?? '');
  const prefix = name ? `${ticker} ${name}` : ticker;
  const extras = [];
  const sector = pick(company, 'sector');
  if (sector) extras.push(String(sector));
  const cap = pick(company, 'market_cap_m', 'marketCapM');
  if (cap !== undefined) extras.push(`市值 ${cap} 百万美元`);
  const fcf = pick(company, 'true_fcf_margin_pct', 'trueFcfMargin');
  if (fcf !== undefined) extras.push(`True FCF 利润率 ${fcf}%`);
  const sbc = pick(company, 'sbc_pct_revenue', 'sbcPctRevenue');
  if (sbc !== undefined) extras.push(`SBC/营收 ${sbc}%`);
  return [prefix, ...extras].join(' | ').replace(/\s+/g, ' ').trim();
}

function companyCandidate(company) {
  const ticker = normalizeTicker(pick(company, 'ticker'));
  if (!ticker) return null;
  return {
    ref: `${ADAPTER_ID}@company=${ticker}`,
    text: candidateText(company, ticker)
  };
}

async function searchTicker(rawTicker, ctx, signal) {
  const ticker = normalizeTicker(rawTicker);
  if (!ticker) return [];
  const result = await callUpstream('amber_get_company', { ticker }, ctx, signal);
  if (result?.isError) return [];
  const text = textOf(result).replace(/\s+/g, ' ').trim();
  if (!text) return [];
  return [{
    ref: `${ADAPTER_ID}@company=${ticker}`,
    text: `${ticker} — ${text.slice(0, 280)}`
  }];
}

async function searchScreen(filters, options, ctx, signal) {
  if (filters.lens && !LENSES.has(filters.lens)) return [];
  const limit = clampLimit(options?.recallLimit);
  const data = await callJson(
    'amber_screen_companies',
    { ...filters, limit },
    ctx,
    signal
  );
  if (!Array.isArray(data.companies)) {
    throw makeError('上游筛选结果缺少 companies', 'UPSTREAM_BAD_RESPONSE');
  }
  return data.companies.map(companyCandidate).filter(Boolean);
}

async function runSearch(query, options, ctx, signal) {
  const match = /^(ticker|lens|sector):(.+)$/i.exec(query);
  if (!match) return [];
  const kind = match[1].toLowerCase();
  const value = match[2].trim();
  if (kind === 'ticker') return await searchTicker(value, ctx, signal);
  if (kind === 'lens') {
    return await searchScreen({ lens: value.toLowerCase() }, options, ctx, signal);
  }
  return await searchScreen({ sector: value }, options, ctx, signal);
}

export const engine = {
  id: 'gateway.search:amber-finance',
  group: 'gateway.search',
  name: 'amber-finance',
  displayName: 'Amber Finance 股票筛选',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: [
      'lens:cash-machines',
      'sector:semiconductors',
      'ticker:NVDA'
    ]
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const results = await runSearch(
          String(query ?? '').trim(),
          options,
          ctx,
          options?.signal
        );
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
