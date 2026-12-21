const ADAPTER_ID = 'with-postage-usps-letters-and-certif-6a223ea8';
const TOOL_KEY = 'with_postage_usps_get_mailing_options';
const ENGINE_ID = `gateway.search:${ADAPTER_ID}`;

const SERVICES = [
  {
    id: 'first_class',
    name: 'First-Class Mail',
    terms: ['first_class', 'first-class', 'first class', 'firstclass', '平信', '普通信', '标准信', 'standard']
  },
  {
    id: 'certified',
    name: 'Certified Mail',
    terms: ['certified', '挂号', '追踪', 'tracking']
  },
  {
    id: 'certified_receipt',
    name: 'Certified Mail with Electronic Return Receipt',
    terms: [
      'certified_receipt', 'certified receipt', 'return receipt', 'electronic return receipt',
      'certified', '挂号', '回执', '签收', '签名', 'signature', 'receipt'
    ]
  }
];

const GENERIC_TERMS = [
  'usps', 'mail', 'mailing', 'letter', 'postage', 'price', 'prices', 'cost', 'rate', 'rates',
  '邮资', '邮费', '价格', '费用', '多少钱', '寄信', '信件', '邮寄'
];

const EXTRA_PRICE_FIELDS = ['editorUrl', 'uploadUrl', 'minimumDepositCents', 'receiptDifferenceCents'];

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function isPlain(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isServiceId(value) {
  return SERVICES.some((service) => service.id === value);
}

function isServiceArray(value) {
  return value.some((entry) => isPlain(entry)
    && (isServiceId(entry.id) || isServiceId(entry.service) || isServiceId(entry.key)));
}

function findServiceContainer(root) {
  const queue = [root];
  for (let index = 0; index < queue.length; index += 1) {
    const current = queue[index];
    if (Array.isArray(current)) {
      if (isServiceArray(current)) return current;
      queue.push(...current);
      continue;
    }
    if (!isPlain(current)) continue;
    if (SERVICES.some((service) => Object.prototype.hasOwnProperty.call(current, service.id))) return current;
    queue.push(...Object.values(current));
  }
  return null;
}

function lookupEntry(container, id) {
  if (Array.isArray(container)) {
    return container.find((entry) => isPlain(entry)
      && (entry.id === id || entry.service === id || entry.key === id));
  }
  return container[id];
}

function priceCentsOf(entry) {
  if (typeof entry === 'number' && Number.isFinite(entry)) return entry;
  if (isPlain(entry) && Number.isFinite(entry.priceCents)) return entry.priceCents;
  return null;
}

function readCatalog(data) {
  const container = findServiceContainer(data);
  if (!container) throw new Error('无法解析上游返回的 USPS 服务价格');
  return SERVICES.map((def) => {
    const entry = lookupEntry(container, def.id);
    return {
      def,
      entry: isPlain(entry) ? entry : {},
      priceCents: priceCentsOf(entry)
    };
  });
}

function parseContent(res) {
  const text = (res?.content ?? [])
    .filter((part) => part?.type === 'text')
    .map((part) => part.text)
    .join('');
  if (!text) throw new Error('上游未返回内容');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游返回内容不是 JSON');
  }
}

function upstreamError(res) {
  const text = (res?.content ?? [])
    .map((part) => part?.text)
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ');
  return text ? `上游工具报错：${text.slice(0, 200)}` : '上游工具报错';
}

async function callOptions(ctx) {
  const res = await ctx.mcp.call(TOOL_KEY, {});
  if (res?.isError) throw new Error(upstreamError(res));
  const data = res?.structuredContent ?? parseContent(res);
  if (!isPlain(data)) throw new Error('上游返回格式无效');
  return data;
}

function parseAddress(address) {
  const match = /^price=(first_class|certified|certified_receipt)$/.exec(address);
  if (match) return { service: match[1] };
  if (address === 'collection=mailing_prices') return { collection: true };
  return fail('OBJECT_INVALID_REF', '未知地址');
}

function formatPrice(cents) {
  return `$${(cents / 100).toFixed(2)}`;
}

function buildPriceData(item, data) {
  const out = {
    service: item.def.id,
    name: item.def.name,
    priceCents: item.priceCents,
    currency: 'USD',
    available: true
  };
  if (typeof item.entry.url === 'string') out.url = item.entry.url;
  for (const field of EXTRA_PRICE_FIELDS) {
    if (data[field] !== undefined) out[field] = data[field];
  }
  if (typeof data.workflow?.agentCanCreateDraft === 'boolean') {
    out.agentCanCreateDraft = data.workflow.agentCanCreateDraft;
  }
  return out;
}

function collectionResult(catalog, data) {
  const items = catalog
    .filter((item) => item.priceCents !== null)
    .map((item) => ({
      ref: `${ADAPTER_ID}@price=${item.def.id}`,
      text: `${item.def.name}：${formatPrice(item.priceCents)}`
    }));
  if (!items.length) fail('OBJECT_NOT_FOUND', '上游当前未提供可用邮资');
  const payload = { items, currency: 'USD' };
  for (const field of ['minimumDepositCents', 'receiptDifferenceCents']) {
    if (Number.isFinite(data[field])) payload[field] = data[field];
  }
  if (typeof data.workflow?.agentCanCreateDraft === 'boolean') {
    payload.agentCanCreateDraft = data.workflow.agentCanCreateDraft;
  }
  return { type: 'collection', data: payload, links: {} };
}

export async function resolve(address, _options, ctx) {
  const target = parseAddress(address);
  const data = await callOptions(ctx);
  const catalog = readCatalog(data);
  if (target.collection) return collectionResult(catalog, data);
  const item = catalog.find((entry) => entry.def.id === target.service);
  if (!item || item.priceCents === null) {
    fail('OBJECT_NOT_FOUND', '该 USPS 服务当前未提供邮资');
  }
  return { type: 'price', data: buildPriceData(item, data) };
}

function normalizeQuery(query) {
  return String(query ?? '').toLowerCase().trim();
}

function scoreService(query, def) {
  return def.terms.reduce((score, term) => score + (query.includes(term) ? 1 : 0), 0);
}

function selectServices(query, definitions) {
  const normalized = normalizeQuery(query);
  if (!normalized) return [];
  const scored = definitions
    .map((def) => ({ def, score: scoreService(normalized, def) }))
    .filter((item) => item.score > 0)
    .sort((left, right) => right.score - left.score);
  if (scored.length) return scored.map((item) => item.def.id);
  return GENERIC_TERMS.some((term) => normalized.includes(term))
    ? definitions.map((def) => def.id)
    : [];
}

function singleLineResult(item, data) {
  const ref = `${ADAPTER_ID}@price=${item.def.id}`;
  const url = typeof item.entry.url === 'string' ? item.entry.url : data.editorUrl;
  const parts = [
    `${item.def.name}：${formatPrice(item.priceCents)} USD`,
    '单封 1–5 页黑白信件总价（含打印、地址页、信封与邮资）',
    typeof url === 'string' ? `写信链接 ${url}` : '',
    `ref=${ref}`
  ];
  return { ref, text: parts.filter(Boolean).join('；').replace(/\s+/g, ' ') };
}

export const engine = {
  id: ENGINE_ID,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'With Postage USPS 邮资',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['USPS certified mail price 挂号信价格', 'first class letter postage 平信邮资']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const data = await callOptions(ctx);
        const available = readCatalog(data).filter((item) => item.priceCents !== null);
        const wanted = new Set(selectServices(query, available.map((item) => item.def)));
        const recall = Number.isInteger(options?.recallLimit) && options.recallLimit > 0
          ? options.recallLimit
          : 10;
        const results = available
          .filter((item) => wanted.has(item.def.id))
          .slice(0, recall)
          .map((item) => singleLineResult(item, data));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || '查询失败' }
        };
      }
    }
  }
};
