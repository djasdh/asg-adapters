const ADAPTER = 'uk-legal-research-7b6118f2';
const PREFIX = `${ADAPTER}@`;

const SRC = Object.freeze({
  billSearch: 'uklegal_bills_search',
  billGet: 'uklegal_bills_get',
  citationResolve: 'uklegal_citations_resolve',
  lawSearch: 'uklegal_legislation_search',
  lawToc: 'uklegal_legislation_toc',
  lawSection: 'uklegal_legislation_section'
});

function codedError(code, message) {
  return Object.assign(new Error(message), { code });
}

function invalidRef(message = '未知地址') {
  return codedError('OBJECT_INVALID_REF', message);
}

function resultText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join(' ')
    .trim();
}

function upstreamError(result) {
  const text = resultText(result);
  if (/not.?found|404|does not exist/i.test(text)) {
    return codedError('OBJECT_NOT_FOUND', text || '对象不存在');
  }
  if (/unauthori[sz]ed|forbidden|401|403|credential/i.test(text)) {
    return codedError('OBJECT_AUTH_REQUIRED', text || '需要凭据');
  }
  return new Error(text || '上游读取失败');
}

function payload(result) {
  if (result?.structuredContent != null) return result.structuredContent;
  const text = resultText(result);
  if (!text) throw new Error('上游返回空内容');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游响应不是有效 JSON');
  }
}

async function callData(source, args, ctx) {
  const result = await ctx.mcp.call(source, args);
  if (result?.isError) throw upstreamError(result);
  return payload(result);
}

async function resolveBill(address, ctx) {
  const match = /^bill=(\d+)$/.exec(address);
  if (!match) throw invalidRef();
  const id = Number(match[1]);
  if (!Number.isSafeInteger(id) || id < 1) throw invalidRef();
  const data = await callData(SRC.billGet, { bill_id: id }, ctx);
  return { type: 'bill', data };
}

function parseCitationAddress(address) {
  const raw = address.slice('citation='.length);
  if (!raw) throw invalidRef();
  try {
    const value = decodeURIComponent(raw);
    if (!value.trim()) throw invalidRef();
    return value;
  } catch (error) {
    if (error?.code) throw error;
    throw invalidRef();
  }
}

async function resolveCitation(address, ctx) {
  const citation = parseCitationAddress(address);
  const data = await callData(SRC.citationResolve, { citation }, ctx);
  return { type: 'citation', data };
}

async function resolveLaw(address, ctx) {
  const match = /^law=([a-z]+)\/(\d{4})\/(\d+)(?:\/section\/([A-Za-z0-9]+))?$/.exec(address);
  if (!match) throw invalidRef();
  const type = match[1];
  const year = Number(match[2]);
  const number = Number(match[3]);
  const section = match[4];
  if (year < 1800 || year > 2100 || number < 1) throw invalidRef();
  if (section) {
    const data = await callData(SRC.lawSection, { type, year, number, section }, ctx);
    return { type: 'law', data };
  }
  const data = await callData(SRC.lawToc, { type, year, number }, ctx);
  return { type: 'law', data };
}

export async function resolve(address, { signal, version }, ctx) {
  const value = typeof address === 'string' ? address : '';
  if (value.startsWith('bill=')) return resolveBill(value, ctx);
  if (value.startsWith('citation=')) return resolveCitation(value, ctx);
  if (value.startsWith('law=')) return resolveLaw(value, ctx);
  throw invalidRef();
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function billCandidate(bill) {
  const id = Number(bill?.id);
  if (!Number.isSafeInteger(id) || id < 1) return null;
  const title = oneLine(bill.short_title || bill.long_title || `Bill ${id}`);
  const meta = [
    oneLine(bill.current_house),
    oneLine(bill.current_stage),
    bill.is_act === true ? '已生效' : ''
  ].filter(Boolean).join(' · ');
  return {
    ref: `${PREFIX}bill=${id}`,
    text: meta ? `${title} — ${meta}` : title
  };
}

function lawCandidate(row) {
  const type = oneLine(row?.type).toLowerCase();
  const year = Number(row?.year);
  const number = Number(row?.number);
  if (!/^[a-z]+$/.test(type) || type === 'unknown') return null;
  if (!Number.isInteger(year) || year < 1800 || year > 2100) return null;
  if (!Number.isInteger(number) || number < 1) return null;
  const title = oneLine(row.title || `${type}/${year}/${number}`);
  return {
    ref: `${PREFIX}law=${type}/${year}/${number}`,
    text: `${title} — ${type.toUpperCase()} ${year}/${number}`
  };
}

async function searchBills(query, limit, ctx) {
  const data = await callData(SRC.billSearch, { query, limit }, ctx);
  if (!Array.isArray(data?.bills)) throw new Error('法案搜索响应格式异常');
  return data.bills.map(billCandidate).filter(Boolean);
}

async function searchLaws(query, limit, ctx) {
  const data = await callData(SRC.lawSearch, { query, limit }, ctx);
  if (!Array.isArray(data?.results)) throw new Error('立法搜索响应格式异常');
  return data.results.map(lawCandidate).filter(Boolean);
}

export const engine = {
  id: 'gateway.search:uk-legal-research-7b6118f2',
  group: 'gateway.search',
  name: 'uk-legal-research-7b6118f2',
  displayName: '英国法律检索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['online safety bill', 'Housing Act 1988', 'data protection personal data']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const q = oneLine(query);
      if (!q) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: '查询不能为空' }
        };
      }
      const cap = Math.max(1, Math.min(50, Number(options?.recallLimit) || 10));
      const per = Math.max(1, Math.ceil(cap / 2));
      try {
        const settled = await Promise.allSettled([
          searchBills(q, per, ctx),
          searchLaws(q, per, ctx)
        ]);
        const results = [];
        const errors = [];
        for (const item of settled) {
          if (item.status === 'fulfilled') results.push(...item.value);
          else errors.push(item.reason);
        }
        if (errors.length === settled.length) throw errors[0];
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: results.slice(0, cap)
        };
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
