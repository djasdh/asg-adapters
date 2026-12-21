const ADAPTER_ID = 'seekapi-china-supplier-quotes-for-ag-79a0a221';

const SERVICES = Object.freeze({
  verified_rfq_basic: Object.freeze({
    tool: 'seekapi_rfq_discovery',
    title: 'SeekAPI Verified RFQ Basic',
    keywords: Object.freeze([
      'rfq', 'verified rfq', 'supplier', 'suppliers', 'supplier quotes',
      'quotation', 'quote', 'quotes', '供应商', '供应商报价', '报价比较',
      '询价', '采购', '寻源',
    ]),
  }),
  china_supply_check: Object.freeze({
    tool: 'seekapi_supply_check_discovery',
    title: 'SeekAPI China Supply Check',
    keywords: Object.freeze([
      'china supply check', 'supply check', 'supplier screening', 'screening',
      'shortlist', '供应商筛查', '供应商筛选', '筛查', '筛选', '核查', '候选供应商',
    ]),
  }),
});

const GENERIC_TERMS = Object.freeze([
  'seekapi', 'price', 'pricing', 'cost', 'fee', 'service',
  '价格', '报价', '费用', '收费', '服务',
]);

const REF_PATTERN = /^price=([a-z][a-z0-9_]*)$/;

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function contentText(content) {
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join(' ')
    .trim();
}

function toolError(result) {
  const message = contentText(result?.content) || '上游工具调用失败';
  if (/unauthori[sz]ed|authentication|api[_ -]?key|forbidden|login|credential/i.test(message)) {
    return fail('OBJECT_AUTH_REQUIRED', `上游要求认证：${message}`);
  }
  return fail('UPSTREAM_ERROR', message);
}

function parseContentBlocks(content) {
  if (!Array.isArray(content)) return undefined;
  for (let index = content.length - 1; index >= 0; index -= 1) {
    const text = content[index]?.text;
    if (typeof text !== 'string') continue;
    const payload = parseJson(text.trim());
    if (isRecord(payload)) return payload;
  }
  return undefined;
}

function readResult(result) {
  if (result?.isError) throw toolError(result);
  if (isRecord(result?.structuredContent)) return result.structuredContent;
  const fromBlocks = parseContentBlocks(result?.content);
  if (fromBlocks) return fromBlocks;
  throw fail('UPSTREAM_ERROR', '上游未返回可解析的 JSON 对象');
}

async function callDiscovery(tool, signal, ctx) {
  const result = await ctx.mcp.call(tool, {}, { signal });
  return readResult(result);
}

function parseRef(address) {
  const match = REF_PATTERN.exec(String(address ?? ''));
  if (!match) throw fail('OBJECT_INVALID_REF', '价格对象地址格式应为 price=<service>');
  const id = match[1];
  if (!Object.hasOwn(SERVICES, id)) {
    throw fail('OBJECT_NOT_FOUND', `未知价格对象：${id}`);
  }
  return { id, service: SERVICES[id] };
}

export async function resolve(address, { signal }, ctx) {
  const { id, service } = parseRef(address);
  const discovery = await callDiscovery(service.tool, signal, ctx);
  return {
    type: 'price',
    data: {
      service: id,
      name: service.title,
      discovery,
    },
  };
}

function matchesKeywords(service, query) {
  const terms = [service.title, ...service.keywords].map((term) => term.toLowerCase());
  return terms.some((term) => term.includes(query) || query.includes(term));
}

function selectServices(query) {
  const normalized = String(query ?? '').trim().toLowerCase();
  if (!normalized) return [];
  const entries = Object.entries(SERVICES);
  const matched = entries.filter(([, service]) => matchesKeywords(service, normalized));
  if (matched.length > 0) return matched;
  return GENERIC_TERMS.some((term) => normalized.includes(term)) ? entries : [];
}

function formatResult(service, discovery) {
  const compact = JSON.stringify(discovery).replace(/[\u2028\u2029]/g, ' ');
  return `${service.title} 实时发现：${compact}`;
}

async function searchService(id, service, options, ctx) {
  const discovery = await callDiscovery(service.tool, options?.signal, ctx);
  return {
    ref: `${ADAPTER_ID}@price=${id}`,
    text: formatResult(service, discovery),
  };
}

async function runSearch(query, options, ctx) {
  const selected = selectServices(query);
  if (selected.length === 0) return [];
  const settled = await Promise.allSettled(
    selected.map(([id, service]) => searchService(id, service, options, ctx)),
  );
  const rejected = settled.find((item) => item.status === 'rejected');
  if (rejected) throw rejected.reason;
  return settled.map((item) => item.value);
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

export const engine = {
  id: 'gateway.search:seekapi-china-supplier-quotes-for-ag-79a0a221',
  group: 'gateway.search',
  name: 'seekapi',
  displayName: 'SeekAPI 服务价格',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'Verified RFQ price',
        'China Supply Check 价格',
        '供应商筛查 费用',
        'SeekAPI 价格',
      ],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const results = await runSearch(query, options, ctx);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: errorMessage(error) },
        };
      }
    },
  },
};
