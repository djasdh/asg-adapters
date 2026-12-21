const ADAPTER = 'stock-research-3cb0439d';
const TICKER_RE = /^[A-Z0-9.^=-]{1,24}$/;
const PERIODS = new Set(['1mo', '3mo', '6mo', '1y', '2y', '5y', '10y', 'max']);
const INTERVALS = new Set(['1d', '1wk', '1mo']);
const SECTIONS = new Set(['business', 'risk_factors', 'mda']);
const FORMS = new Map([
  ['10-K', '10-K'],
  ['10-Q', '10-Q'],
  ['8-K', '8-K'],
  ['20-F', '20-F'],
  ['6-K', '6-K'],
  ['DEF14A', 'DEF 14A']
]);
const AUTH_RE = /auth|unauthor|forbidden|bearer|token|credential|api[ -]?key|401|403/i;
const NOT_FOUND_RE = /no (?:quote|price history|company data|symbols?|.*?filings?|data)|not found|could not locate|invalid filing_id/i;

function invalid(message = '地址格式无效') {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function notFound(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_NOT_FOUND' });
}

function fail(tool, message) {
  return Object.assign(new Error(`上游 ${tool} 失败: ${message}`), { code: 'OBJECT_UPSTREAM' });
}

function classifyText(raw, tool) {
  const text = String(raw ?? '未知错误').replace(/\s+/g, ' ').trim().slice(0, 500) || '未知错误';
  if (AUTH_RE.test(text)) {
    return Object.assign(new Error(`上游需要凭据: ${text}`), { code: 'OBJECT_AUTH_REQUIRED' });
  }
  if (NOT_FOUND_RE.test(text)) {
    return Object.assign(new Error(text), { code: 'OBJECT_NOT_FOUND' });
  }
  return fail(tool, text);
}

function normalizeError(err, tool) {
  if (err && typeof err === 'object' && typeof err.code === 'string' && err.code.startsWith('OBJECT_')) {
    return err;
  }
  return classifyText(err?.message ?? err, tool);
}

function extractText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const parts = [];
  for (const item of content) {
    if (item && typeof item.text === 'string') parts.push(item.text);
  }
  return parts.join('\n').trim();
}

function unwrapResult(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const keys = Object.keys(value);
    if (keys.length === 1 && keys[0] === 'result' && value.result && typeof value.result === 'object') {
      return value.result;
    }
  }
  return value;
}

function decodeResult(result, tool) {
  if (!result) throw fail(tool, '上游无响应');
  const text = extractText(result);
  if (result.isError) throw classifyText(text || '上游工具返回错误', tool);
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    return unwrapResult(result.structuredContent);
  }
  if (text) {
    try {
      return unwrapResult(JSON.parse(text));
    } catch {
      throw fail(tool, '上游响应不是合法 JSON');
    }
  }
  throw fail(tool, '上游响应为空');
}

async function callTool(tool, args, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (err) {
    throw normalizeError(err, tool);
  }
  return decodeResult(result, tool);
}

function splitAddress(address) {
  const parts = String(address).split(';');
  const head = parts[0];
  const params = Object.create(null);
  for (const part of parts.slice(1)) {
    const pos = part.indexOf('=');
    if (pos <= 0) throw invalid('参数格式无效');
    const key = part.slice(0, pos);
    const value = part.slice(pos + 1);
    if (!value || key in params) throw invalid('参数重复或为空');
    params[key] = value;
  }
  return { head, params };
}

function onlyKeys(params, allowed) {
  for (const key of Object.keys(params)) {
    if (!allowed.includes(key)) throw invalid(`不支持的参数: ${key}`);
  }
}

function requireKeys(params, keys) {
  for (const key of keys) {
    if (!(key in params)) throw invalid(`缺少参数: ${key}`);
  }
}

function parseIntRange(raw, min, max) {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) throw invalid('参数必须是整数');
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) throw invalid('参数超出范围');
  return value;
}

function parseTicker(raw) {
  const ticker = String(raw ?? '').trim().toUpperCase();
  if (!TICKER_RE.test(ticker)) throw invalid('股票代码格式无效');
  return ticker;
}

function parsePrice(address) {
  const { head, params } = splitAddress(address);
  const ticker = parseTicker(head);
  onlyKeys(params, ['period', 'interval']);
  const period = params.period ?? '6mo';
  if (!PERIODS.has(period)) throw invalid('period 无效');
  const interval = params.interval ?? '1d';
  if (!INTERVALS.has(interval)) throw invalid('interval 无效');
  return { ticker, period, interval };
}

function parseFiling(address) {
  const { head, params } = splitAddress(address);
  const ticker = parseTicker(head);
  onlyKeys(params, ['form', 'index', 'section', 'offset', 'chars']);
  requireKeys(params, ['form', 'index']);
  const formType = FORMS.get(params.form);
  if (!formType) throw invalid('form 无效');
  const index = parseIntRange(params.index, 0, 14);
  const section = params.section ?? 'risk_factors';
  if (!SECTIONS.has(section)) throw invalid('section 无效');
  const offset = params.offset === undefined ? 0 : parseIntRange(params.offset, 0, 1000000000);
  const chars = params.chars === undefined ? 8000 : parseIntRange(params.chars, 1000, 20000);
  return { ticker, formToken: params.form, formType, index, section, offset, chars };
}

function stockRef(ticker) {
  return `${ADAPTER}@stock=${ticker}`;
}

function priceRef(ticker, period, interval) {
  return `${ADAPTER}@price=${ticker};period=${period};interval=${interval}`;
}

function filingRef(p, offset) {
  return `${ADAPTER}@filing=${p.ticker};form=${p.formToken};index=${p.index};section=${p.section};offset=${offset};chars=${p.chars}`;
}

function requireDataObject(body, tool, label) {
  const value = body?.data;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw fail(tool, `响应缺少 ${label}`);
  }
  return value;
}

function quoteSymbol(quote, fallback) {
  const raw = typeof quote.symbol === 'string' ? quote.symbol.trim().toUpperCase() : '';
  return TICKER_RE.test(raw) ? raw : fallback;
}

function pickFiling(list, index) {
  if (!Array.isArray(list) || list.length <= index) {
    throw notFound('该 index 处没有申报记录，请核对 form 与 index');
  }
  const filing = list[index];
  const hasId = filing && typeof filing.filing_id === 'string' && filing.filing_id.length > 0;
  if (!hasId) throw fail('search_filings', '申报记录缺少 filing_id');
  return filing;
}

function nextOffset(page, current) {
  if (page.has_more !== true) return null;
  const next = page.next_offset;
  return Number.isInteger(next) && next > current ? next : null;
}

function filingLinks(p, page) {
  const links = {
    stock: { ref: stockRef(p.ticker), text: p.ticker }
  };
  const next = nextOffset(page, p.offset);
  if (next !== null) {
    links.next = {
      ref: filingRef(p, next),
      text: `${p.formType} ${p.section} 下一页（offset ${next}）`
    };
  }
  if (p.offset > 0) {
    links.prev = {
      ref: filingRef(p, Math.max(0, p.offset - p.chars)),
      text: `${p.formType} ${p.section} 上一页`
    };
  }
  return links;
}

async function resolveStock(address, ctx) {
  const ticker = parseTicker(address);
  const body = await callTool('get_quote', { ticker }, ctx);
  const quote = requireDataObject(body, 'get_quote', '行情对象');
  const symbol = quoteSymbol(quote, ticker);
  return {
    type: 'stock',
    data: body,
    links: {
      price: {
        ref: priceRef(symbol, '6mo', '1d'),
        text: `${symbol} 6个月日线价格`
      }
    }
  };
}

async function resolvePrice(address, ctx) {
  const p = parsePrice(address);
  const body = await callTool('get_price_history', {
    ticker: p.ticker,
    period: p.period,
    interval: p.interval,
    max_rows: 40
  }, ctx);
  const price = requireDataObject(body, 'get_price_history', '价格历史对象');
  if (!Array.isArray(price.rows) || !price.summary) {
    throw fail('get_price_history', '价格历史缺少 summary 或 rows');
  }
  return {
    type: 'price',
    data: body,
    links: {
      stock: { ref: stockRef(p.ticker), text: p.ticker }
    }
  };
}

async function resolveFiling(address, ctx) {
  const p = parseFiling(address);
  const listBody = await callTool('search_filings', {
    ticker: p.ticker,
    form_type: p.formType,
    limit: p.index + 1
  }, ctx);
  const filing = pickFiling(listBody?.data, p.index);
  const pageBody = await callTool('get_filing_section', {
    filing_id: filing.filing_id,
    section: p.section,
    offset: p.offset,
    max_chars: p.chars
  }, ctx);
  const page = requireDataObject(pageBody, 'get_filing_section', '分页文本对象');
  if (typeof page.text !== 'string') throw fail('get_filing_section', '分页结果缺少 text 字符串');
  return {
    type: 'filing',
    data: {
      filing,
      page,
      source: pageBody.source ?? null,
      as_of: pageBody.as_of ?? null,
      warning: pageBody.warning ?? null
    },
    links: filingLinks(p, page)
  };
}

export async function resolve(address, _context, ctx) {
  if (typeof address !== 'string') throw invalid();
  if (address.startsWith('stock=')) return resolveStock(address.slice(6), ctx);
  if (address.startsWith('price=')) return resolvePrice(address.slice(6), ctx);
  if (address.startsWith('filing=')) return resolveFiling(address.slice(7), ctx);
  throw invalid('未知对象类型');
}

function clampRecall(value) {
  if (!Number.isInteger(value) || value < 1) return 6;
  return Math.min(10, value);
}

function toSearchResult(quote) {
  if (!quote || typeof quote !== 'object') return null;
  const raw = typeof quote.symbol === 'string' ? quote.symbol.trim() : '';
  if (!TICKER_RE.test(raw.toUpperCase())) return null;
  const symbol = raw.toUpperCase();
  const fields = [quote.name, symbol, quote.exchange, quote.type]
    .filter(Boolean)
    .map((value) => String(value).replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  if (fields.length === 0) fields.push(symbol);
  return {
    ref: stockRef(symbol),
    text: fields.join(' | ').slice(0, 500)
  };
}

export const engine = {
  id: 'gateway.search:stock-research-3cb0439d',
  group: 'gateway.search',
  name: 'stock-research-3cb0439d',
  displayName: '股票研究',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Reliance', 'Infosys', 'Apple']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = typeof query === 'string' ? query.trim() : '';
        if (!q) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'api', message: '查询不能为空' }
          };
        }
        const maxResults = clampRecall(options?.recallLimit);
        const body = await callTool('search_ticker', { query: q, max_results: maxResults }, ctx);
        const rows = Array.isArray(body?.data) ? body.data : [];
        const results = rows.map(toSearchResult).filter(Boolean).slice(0, maxResults);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (err) {
        if (err?.code === 'OBJECT_NOT_FOUND') {
          return { ok: true, latencyMs: Date.now() - started, results: [] };
        }
        const raw = err?.message ? String(err.message) : '上游搜索失败';
        const message = raw.replace(/\s+/g, ' ').trim() || '上游搜索失败';
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message }
        };
      }
    }
  }
};
