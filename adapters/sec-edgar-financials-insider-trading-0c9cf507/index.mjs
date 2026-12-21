const ADAPTER_ID = 'sec-edgar-financials-insider-trading-0c9cf507';
const ENGINE_NAME = ADAPTER_ID;
const TOOL_FILINGS = 'get_filings';
const TOOL_SEARCH = 'search_filings';

const REF_RE = /^form=([A-Za-z0-9.-]{1,20})\/([0-9]{10}-[0-9]{2}-[0-9]{6})$/;
const ACCESSION_KEYS = ['accessionNumber', 'accessionNo', 'accession', 'accession_number', 'accession_no', 'id'];
const FORM_KEYS = ['formType', 'form_type', 'form', 'type'];
const DATE_KEYS = ['filingDate', 'filing_date', 'file_date', 'filedAt', 'date'];
const COMPANY_KEYS = ['companyName', 'company_name', 'company', 'title', 'display_names'];
const URL_KEYS = ['secUrl', 'sec_url', 'documentUrl', 'document_url', 'filingUrl', 'filing_url', 'url'];
const INDEX_KEYS = ['filingIndexUrl', 'filing_index_url', 'indexUrl', 'index_url'];
const TICKER_KEYS = ['ticker', 'symbol'];

function objectError(code, message) {
  return Object.assign(new Error(message), { code });
}

function stringField(record, keys) {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return '';
}

function canonicalAccession(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const compact = raw.replace(/[^0-9A-Za-z]/g, '');
  if (/^[0-9]{18}$/.test(compact)) {
    return `${compact.slice(0, 10)}-${compact.slice(10, 12)}-${compact.slice(12)}`;
  }
  return raw.toUpperCase();
}

function normalizeAccession(value) {
  return canonicalAccession(value).replace(/[^0-9A-Za-z]/g, '').toUpperCase();
}

function tickerFromDisplay(value) {
  const match = /\(([A-Za-z][A-Za-z0-9.-]{0,9})\)\s*\(CIK\b/i.exec(String(value || ''));
  return match ? match[1].toUpperCase() : '';
}

function tickerField(record) {
  const direct = stringField(record, TICKER_KEYS);
  if (direct) return direct.toUpperCase();
  if (Array.isArray(record.tickers) && typeof record.tickers[0] === 'string') {
    return record.tickers[0].toUpperCase();
  }
  return tickerFromDisplay(stringField(record, ['display_names', 'displayName']));
}

function normalizeRecord(record, fallbackTicker) {
  if (!record || typeof record !== 'object') return null;
  const source = record._source && typeof record._source === 'object' ? record._source : {};
  const base = { ...source, ...record };
  return {
    ...base,
    ticker: tickerField(base) || (fallbackTicker || ''),
    accession: canonicalAccession(stringField(base, ACCESSION_KEYS)),
    formType: stringField(base, FORM_KEYS),
    filingDate: stringField(base, DATE_KEYS),
    companyName: stringField(base, COMPANY_KEYS),
    secUrl: stringField(base, URL_KEYS),
    indexUrl: stringField(base, INDEX_KEYS)
  };
}

function extractList(payload) {
  if (Array.isArray(payload)) return payload;
  const candidates = [payload.filings, payload.forms, payload.results, payload.items, payload.data];
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) return candidate;
    if (candidate && typeof candidate === 'object') {
      const nested = [candidate.filings, candidate.forms, candidate.results, candidate.items];
      const found = nested.find(Array.isArray);
      if (found) return found;
    }
  }
  return [];
}

function parseText(result) {
  const content = result && Array.isArray(result.content) ? result.content : [];
  const part = content.find(item => item && item.type === 'text' && typeof item.text === 'string');
  if (!part) throw new Error('上游未返回文本内容');
  try {
    return JSON.parse(part.text);
  } catch {
    throw new Error('上游返回非 JSON 内容');
  }
}

function readPayload(result) {
  if (result && result.isError) throw upstreamError(result);
  const data = result && result.structuredContent !== undefined ? result.structuredContent : parseText(result);
  if (!data || typeof data !== 'object') throw new Error('上游返回格式无效');
  return data;
}

function errorText(result) {
  const content = result && Array.isArray(result.content) ? result.content : [];
  const part = content.find(item => item && item.type === 'text' && typeof item.text === 'string');
  return part ? part.text.slice(0, 300) : '';
}

function isAuthFailure(text) {
  return /401|403|unauthori[sz]ed|forbidden|api.?key|subscription|not subscribed/i.test(text);
}

function upstreamError(result) {
  const text = errorText(result);
  if (isAuthFailure(text)) {
    return objectError('OBJECT_AUTH_REQUIRED', '上游需要有效的 RapidAPI 密钥或有效订阅');
  }
  return new Error(text ? `上游工具调用失败：${text}` : '上游工具调用失败');
}

async function callTool(ctx, name, args) {
  const result = await ctx.mcp.call(name, args);
  return readPayload(result);
}

function parseRef(address) {
  const match = REF_RE.exec(String(address || ''));
  if (!match) throw objectError('OBJECT_INVALID_REF', '申报表地址无效，应为 form=<ticker>/<accession>');
  return { ticker: match[1].toUpperCase(), accession: match[2] };
}

export async function resolve(address, { signal, version }, ctx) {
  const target = parseRef(address);
  const payload = await callTool(ctx, TOOL_FILINGS, { ticker: target.ticker, limit: 100 });
  const wanted = normalizeAccession(target.accession);
  const records = extractList(payload)
    .map(record => normalizeRecord(record, target.ticker))
    .filter(Boolean);
  const matches = records.filter(record => normalizeAccession(record.accession) === wanted);
  if (matches.length === 0) throw objectError('OBJECT_NOT_FOUND', '在该股票代码的返回结果中未找到指定申报编号');
  if (matches.length > 1) throw objectError('OBJECT_AMBIGUOUS', '上游返回了多条相同申报编号的记录');
  return { type: 'form', data: matches[0] };
}

function clampLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 10;
  return Math.min(50, Math.max(1, Math.floor(number)));
}

function candidateFromRecord(record) {
  const normalized = normalizeRecord(record, '');
  if (!normalized || !normalized.ticker || !REF_RE.test(`form=${normalized.ticker}/${normalized.accession}`)) {
    return null;
  }
  const label = normalized.companyName || normalized.ticker;
  const details = [
    normalized.formType,
    normalized.filingDate,
    normalized.description || normalized.snippet || normalized.title
  ].filter(Boolean);
  const suffix = details.length ? ` · ${details.join(' · ')}` : '';
  const text = `${label}${suffix}`.replace(/\s+/g, ' ').slice(0, 800);
  return {
    ref: `${ADAPTER_ID}@form=${normalized.ticker}/${normalized.accession}`,
    text
  };
}

function messageOf(error) {
  return error && typeof error.message === 'string' && error.message ? error.message : '上游调用失败';
}

export const engine = {
  id: `gateway.search:${ENGINE_NAME}`,
  group: 'gateway.search',
  name: ENGINE_NAME,
  displayName: 'SEC EDGAR 申报全文搜索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['sovereign AI', 'NVIDIA insider trading', '10-K risk factors']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      try {
        const q = String(query || '').trim();
        if (!q) {
          return {
            ok: false,
            latencyMs: Date.now() - startedAt,
            error: { kind: 'api', message: '查询关键词不能为空' }
          };
        }
        const payload = await callTool(ctx, TOOL_SEARCH, { query: q, limit: clampLimit(options?.recallLimit) });
        const results = extractList(payload).map(candidateFromRecord).filter(Boolean);
        return { ok: true, latencyMs: Date.now() - startedAt, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: { kind: 'api', message: messageOf(error) }
        };
      }
    }
  }
};
