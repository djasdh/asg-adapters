const ADAPTER_ID = 'bullrun-global-stock-ucits-etf-resea-7e2b0b0d';
const REF_PREFIX = `${ADAPTER_ID}@`;
const SEARCH_ENGINE_ID = `gateway.search:${ADAPTER_ID}`;

function invalidRef() {
  return Object.assign(new Error('未知或格式错误的对象地址'), { code: 'OBJECT_INVALID_REF' });
}

function textOf(result) {
  const part = Array.isArray(result?.content)
    ? result.content.find((item) => item?.type === 'text')
    : null;
  return (part?.text ?? '').trim();
}

function upstreamFailure(result) {
  const detail = (textOf(result) || '上游工具返回错误').replace(/\s+/g, ' ').slice(0, 300);
  const error = new Error(detail);
  if (/(unauthori[sz]ed|authentication|oauth|401)/i.test(detail)) {
    error.code = 'OBJECT_AUTH_REQUIRED';
  }
  return error;
}

function readPayload(result) {
  if (result?.isError) throw upstreamFailure(result);
  if (result?.structuredContent != null) return result.structuredContent;
  const text = textOf(result);
  if (!text) throw new Error('上游未返回数据');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游返回了无法解析的文本');
  }
}

function arrayField(value) {
  if (!value || typeof value !== 'object') return null;
  for (const key of ['results', 'items', 'stocks', 'etfs']) {
    if (Array.isArray(value[key])) return value[key];
  }
  return null;
}

function listFrom(payload) {
  if (Array.isArray(payload)) return payload;
  const direct = arrayField(payload);
  if (direct) return direct;
  if (!payload || typeof payload !== 'object') return null;
  const nested = payload.data ?? payload.result;
  return nested && typeof nested === 'object' ? arrayField(nested) : null;
}

async function callItems(ctx, tool, query) {
  const payload = readPayload(await ctx.mcp.call(tool, { query }));
  const items = listFrom(payload);
  if (!items) throw new Error(`上游 ${tool} 响应中没有结果列表`);
  return items;
}

function identifierOf(kind, item) {
  if (!item || typeof item !== 'object') return null;
  const keys = kind === 'stock' ? ['ticker', 'symbol'] : ['isin', 'ISIN'];
  for (const key of keys) {
    const value = item[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

function labelOf(item, id) {
  for (const key of ['name', 'companyName', 'fundName', 'longName', 'title']) {
    const value = item?.[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return id;
}

function summarize(kind, id, item) {
  const label = labelOf(item, id);
  const payload = JSON.stringify(item).replace(/\s+/g, ' ');
  return `${kind === 'stock' ? '股票' : 'ETF'} ${id} ${label} | ${payload}`;
}

function toResult(kind, item) {
  const id = identifierOf(kind, item);
  if (!id) return null;
  return {
    ref: `${REF_PREFIX}${kind}=${encodeURIComponent(id)}`,
    text: summarize(kind, id, item),
  };
}

function decodeRef(address) {
  if (typeof address !== 'string' || !address.startsWith(REF_PREFIX)) throw invalidRef();
  const match = /^(stock|etf)=([^@\s]+)$/.exec(address.slice(REF_PREFIX.length));
  if (!match) throw invalidRef();
  let id;
  try {
    id = decodeURIComponent(match[2]);
  } catch {
    throw invalidRef();
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(id)) throw invalidRef();
  return { kind: match[1], id };
}

function matches(kind, item, id) {
  const value = identifierOf(kind, item);
  return value != null && value.toUpperCase() === id.toUpperCase();
}

export async function resolve(address, _options, ctx) {
  const { kind, id } = decodeRef(address);
  const tool = kind === 'stock' ? 'search_stocks' : 'search_etfs';
  const items = await callItems(ctx, tool, id);
  const data = items.find((item) => matches(kind, item, id));
  if (!data) {
    throw Object.assign(new Error(`未找到 ${kind} ${id}`), { code: 'OBJECT_NOT_FOUND' });
  }
  return { type: kind, data };
}

function positiveLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 10;
  return Math.min(Math.floor(number), 50);
}

function errorText(reason) {
  const message = reason instanceof Error ? reason.message : String(reason);
  return message.replace(/\s+/g, ' ').slice(0, 300);
}

function failed(started, message) {
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: { kind: 'api', message },
  };
}

function collect(settled, kind) {
  if (settled.status !== 'fulfilled') return [];
  return settled.value.map((item) => toResult(kind, item)).filter(Boolean);
}

export const engine = {
  id: SEARCH_ENGINE_ID,
  group: 'gateway.search',
  name: 'bullrun',
  displayName: 'Bullrun 股票与 ETF 搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Nestlé', 'Apple', 'S&P 500 UCITS ETF'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const text = typeof query === 'string' ? query.trim() : '';
      if (!text) return failed(started, '查询不能为空');

      const calls = await Promise.allSettled([
        callItems(ctx, 'search_stocks', text),
        callItems(ctx, 'search_etfs', text),
      ]);

      if (calls.every((call) => call.status === 'rejected')) {
        return failed(started, errorText(calls[0].reason));
      }

      const results = [
        ...collect(calls[0], 'stock'),
        ...collect(calls[1], 'etf'),
      ].slice(0, positiveLimit(options?.recallLimit));

      return { ok: true, latencyMs: Date.now() - started, results };
    },
  },
};
