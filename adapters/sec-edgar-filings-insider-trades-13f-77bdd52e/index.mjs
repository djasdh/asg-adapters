const ADAPTER_ID = 'sec-edgar-filings-insider-trades-13f-77bdd52e';
const TOOL = 'search_sec_filings';
const REF_PREFIX = `${ADAPTER_ID}@filing=`;

function upstreamError(message) {
  const text = String(message || 'SEC EDGAR 上游请求失败');
  const authRequired = /401|403|unauthor|forbidden|api.?key|bearer|credit|payment/i.test(text);
  const error = new Error(text);
  error.code = authRequired ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM';
  return error;
}

function errorText(result) {
  const blocks = result?.content ?? [];
  for (const block of blocks) {
    if (block?.type === 'text' && block.text) {
      return String(block.text).replace(/\s+/g, ' ').slice(0, 500);
    }
  }
  return 'SEC EDGAR 上游返回错误';
}

function decode(result) {
  if (!result) throw upstreamError('SEC EDGAR 上游未返回结果');
  if (result.isError) throw upstreamError(errorText(result));
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = (result.content ?? [])
    .filter((block) => block && block.type === 'text')
    .map((block) => block.text ?? '')
    .join('\n')
    .trim();
  if (!text) throw upstreamError('SEC EDGAR 上游未返回可解析内容');
  try {
    return JSON.parse(text);
  } catch {
    throw upstreamError('SEC EDGAR 上游返回了非 JSON 文本');
  }
}

function normalizeAccession(value) {
  if (value === undefined || value === null) return null;
  const digits = String(value).replace(/\D/g, '');
  if (digits.length !== 18) return null;
  return `${digits.slice(0, 10)}-${digits.slice(10, 12)}-${digits.slice(12)}`;
}

function accessionOf(record) {
  return record.accession_number ?? record.accessionNumber ?? record.accession ??
    record.filing_accession_number ?? record.filingAccessionNumber;
}

function urlOf(record) {
  const candidate = record.filing_url ?? record.filingUrl ?? record.document_url ??
    record.documentUrl ?? record.primary_document_url ?? record.url ?? record.link;
  if (typeof candidate !== 'string') return null;
  const trimmed = candidate.trim();
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed;
  return null;
}

function collect(value, out) {
  if (Array.isArray(value)) {
    for (const item of value) collect(item, out);
    return out;
  }
  if (!value || typeof value !== 'object') return out;
  const accession = normalizeAccession(accessionOf(value));
  if (accession) {
    out.push({ accession, raw: value, url: urlOf(value) });
    return out;
  }
  for (const item of Object.values(value)) collect(item, out);
  return out;
}

function extractFilings(result) {
  const records = collect(decode(result), []);
  const seen = new Set();
  return records.filter((record) => {
    if (seen.has(record.accession)) return false;
    seen.add(record.accession);
    return true;
  });
}

function pick(record, keys) {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number') return String(value);
  }
  return '';
}

function summarize(record) {
  const raw = record.raw;
  const parts = [
    pick(raw, ['company_name', 'companyName', 'company', 'entity_name']),
    pick(raw, ['form_type', 'formType', 'form']),
    pick(raw, ['filing_date', 'filingDate', 'date']),
    record.accession,
    record.url
  ].filter(Boolean);
  const text = parts.join(' · ').replace(/\s+/g, ' ').slice(0, 500);
  return text || `SEC 申报 ${record.accession}`;
}

function toResult(record) {
  return { ref: `${REF_PREFIX}${record.accession}`, text: summarize(record) };
}

export async function resolve(address, { signal }, ctx) {
  const match = /^filing=(\d{10}-\d{2}-\d{6})$/.exec(String(address));
  if (!match) {
    throw Object.assign(new Error('未知地址'), { code: 'OBJECT_INVALID_REF' });
  }
  const accession = match[1];
  const result = await ctx.mcp.call(TOOL, { query: accession }, { signal });
  const records = extractFilings(result);
  const record = records.find((item) => item.accession === accession);
  if (!record) {
    throw Object.assign(new Error(`未找到申报文件 ${accession}`), { code: 'OBJECT_NOT_FOUND' });
  }
  return { type: 'filing', data: record.raw };
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: 'sec-edgar-filings',
  displayName: 'SEC EDGAR 申报检索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['Apple 10-K 2024', '8-K material agreement', '0000320193-23-000106']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const text = String(query ?? '').trim();
      if (!text) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'invalid', message: '搜索词不能为空' }
        };
      }
      const limit = Math.min(Math.max(Number(options?.recallLimit) || 10, 1), 50);
      try {
        const result = await ctx.mcp.call(TOOL, { query: text, limit }, { signal: options?.signal });
        const results = extractFilings(result).slice(0, limit).map(toResult);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || 'SEC EDGAR 上游请求失败' }
        };
      }
    }
  }
};
