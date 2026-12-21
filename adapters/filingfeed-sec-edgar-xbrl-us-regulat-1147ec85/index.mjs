const ADAPTER_ID = 'filingfeed-sec-edgar-xbrl-us-regulat-1147ec85';
const ENGINE_ID = `gateway.search:${ADAPTER_ID}`;
const ACCESSION_RE = /^\d{10}-\d{2}-\d{6}$/;
const DOCUMENT_RE = /^[A-Za-z0-9][A-Za-z0-9-]*$/;
const PAYMENT_RE = /(?:402|payment|x402)/i;

function invalidRef(message) {
  return Object.assign(new Error(`无效地址：${message}`), { code: 'OBJECT_INVALID_REF' });
}

function notFound(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_NOT_FOUND' });
}

function authRequired() {
  return Object.assign(
    new Error('上游要求 x402 付款，当前网关未配置可用的付款签名'),
    { code: 'OBJECT_AUTH_REQUIRED' }
  );
}

function textOf(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function upstreamFailure(result) {
  const message = textOf(result);
  if (PAYMENT_RE.test(message)) return authRequired();
  return new Error(message ? message.slice(0, 300) : '上游工具调用失败');
}

function parseText(result) {
  const text = textOf(result);
  if (!text) throw new Error('上游未返回数据');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游返回不是有效 JSON');
  }
}

function unwrap(result) {
  if (result?.isError) throw upstreamFailure(result);
  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object') return structured;
  return parseText(result);
}

function mapThrown(error) {
  const message = String(error?.message ?? error);
  return PAYMENT_RE.test(message) ? authRequired() : error;
}

async function callJson(tool, args, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    throw mapThrown(error);
  }
  return unwrap(result);
}

function arrayField(data, name) {
  const value = data?.[name];
  if (!Array.isArray(value)) throw new Error(`上游响应缺少 ${name} 数组`);
  return value;
}

function parseAddress(address) {
  if (typeof address !== 'string') throw invalidRef('地址必须是字符串');
  const index = address.indexOf('=');
  if (index <= 0) throw invalidRef('缺少对象类型');
  return {
    type: address.slice(0, index),
    params: new URLSearchParams(address.slice(index + 1))
  };
}

function requireParam(params, name) {
  const value = params.get(name)?.trim();
  if (!value) throw invalidRef(`缺少参数 ${name}`);
  return value;
}

function companyArgs(params, limit) {
  const ticker = params.get('ticker')?.trim();
  const cik = params.get('cik')?.trim();
  if (!ticker && !cik) throw invalidRef('需要 ticker 或 cik');
  const args = ticker ? { ticker: ticker.toUpperCase() } : { cik };
  if (limit !== undefined) args.limit = limit;
  return args;
}

function parsePeriods(value) {
  if (value === null || value === '') return undefined;
  const periods = Number(value);
  if (!Number.isInteger(periods) || periods < 1 || periods > 16) {
    throw invalidRef('periods 必须为 1-16 的整数');
  }
  return periods;
}

async function resolveFiling(params, ctx) {
  const accession = requireParam(params, 'accession');
  if (!ACCESSION_RE.test(accession)) throw invalidRef('accession 格式错误');
  const args = companyArgs(params, 50);
  const data = await callJson('sec_filings', args, ctx);
  const filings = arrayField(data, 'filings');
  const item = filings.find((row) => row && row.accessionNumber === accession);
  if (!item) throw notFound('未在该公司最近 50 条披露中找到该 filing');
  return {
    type: 'filing',
    data: {
      ticker: data.ticker ?? null,
      cik: data.cik ?? null,
      companyName: data.companyName ?? null,
      sicDescription: data.sicDescription ?? null,
      exchanges: Array.isArray(data.exchanges) ? data.exchanges : [],
      ...item,
      fetchedAt: data.fetchedAt ?? null
    }
  };
}

async function resolveFinancials(params, ctx) {
  const args = companyArgs(params);
  const periods = parsePeriods(params.get('periods'));
  if (periods !== undefined) args.periods = periods;
  const data = await callJson('sec_financials', args, ctx);
  if (!data.metrics || typeof data.metrics !== 'object' || Array.isArray(data.metrics)) {
    throw new Error('上游响应缺少 metrics 对象');
  }
  return { type: 'financials', data };
}

async function resolveRegulation(params, ctx) {
  const query = requireParam(params, 'q');
  const documentNumber = requireParam(params, 'document');
  if (!DOCUMENT_RE.test(documentNumber)) throw invalidRef('document 格式错误');
  const data = await callJson('us_regulations', { query, limit: 25 }, ctx);
  const documents = arrayField(data, 'documents');
  const document = documents.find((row) => row && row.documentNumber === documentNumber);
  if (!document) throw notFound('未在该查询的前 25 条结果中找到该法规文件');
  return {
    type: 'regulation',
    data: {
      ...document,
      query: data.query ?? query,
      totalCount: data.totalCount ?? null,
      fetchedAt: data.fetchedAt ?? null
    }
  };
}

export async function resolve(address, _options, ctx) {
  const { type, params } = parseAddress(address);
  if (type === 'filing') return resolveFiling(params, ctx);
  if (type === 'financials') return resolveFinancials(params, ctx);
  if (type === 'regulation') return resolveRegulation(params, ctx);
  throw invalidRef(`未知对象类型 ${type}`);
}

function searchLimit(recallLimit) {
  const value = Number(recallLimit);
  if (!Number.isFinite(value)) return 10;
  return Math.min(Math.max(Math.trunc(value), 1), 25);
}

function regulationText(document) {
  const agencies = Array.isArray(document.agencies) ? document.agencies.join(', ') : '';
  const parts = [
    document.title,
    document.type,
    document.publicationDate,
    agencies,
    document.abstract
  ].filter((value) => typeof value === 'string' && value.trim());
  return parts.join(' | ').replace(/\s+/g, ' ').trim().slice(0, 1200);
}

function searchFailure(started, error) {
  const kind = error?.code === 'OBJECT_AUTH_REQUIRED' ? 'auth' : 'api';
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: { kind, message: error?.message || '搜索失败' }
  };
}

export const engine = {
  id: ENGINE_ID,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'FilingFeed 美国联邦法规',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['stablecoin', 'digital asset custody', 'executive order artificial intelligence']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        if (options?.signal?.aborted) {
          throw Object.assign(new Error('搜索已取消'), { code: 'OBJECT_ABORTED' });
        }
        const q = String(query ?? '').trim();
        if (!q) throw new Error('查询词不能为空');
        const data = await callJson(
          'us_regulations',
          { query: q, limit: searchLimit(options?.recallLimit) },
          ctx
        );
        const documents = arrayField(data, 'documents');
        const results = documents
          .filter((row) => row && typeof row.documentNumber === 'string')
          .map((row) => ({
            ref: `${ADAPTER_ID}@regulation=q=${encodeURIComponent(q)}&document=${encodeURIComponent(row.documentNumber)}`,
            text: regulationText(row)
          }));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return searchFailure(started, error);
      }
    }
  }
};
