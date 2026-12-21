const ADAPTER = 'uk-companies-house-leads-92d74387';
const SOURCE = 'apify_uk_companies_house';

function invalidRef() {
  return Object.assign(new Error('线索地址无效：需要 percent-encoded 查询串和 _row 行号'), {
    code: 'OBJECT_INVALID_REF',
  });
}

function notFound(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_NOT_FOUND' });
}

function isAuthError(error) {
  const text = `${error?.message || ''} ${error?.code || ''}`;
  return /401|403|unauthor|forbidden|authorization|token|授权|凭据/i.test(text);
}

function parseScalar(text) {
  if (text === 'true') return true;
  if (text === 'false') return false;
  if (/^-?\d+(?:\.\d+)?$/.test(text)) return Number(text);
  if (text.includes(',')) return text.split(',').map(parseScalar);
  return text;
}

function paramsToInput(params) {
  const input = {};
  for (const [key, raw] of params) {
    if (!key) continue;
    const value = parseScalar(raw);
    const previous = input[key];
    if (previous === undefined) input[key] = value;
    else if (Array.isArray(previous)) previous.push(value);
    else input[key] = [previous, value];
  }
  return input;
}

function parseQuery(query) {
  const text = typeof query === 'string' ? query.trim().replace(/^\?/, '') : '';
  if (!text) throw new Error('查询不能为空');
  const params = new URLSearchParams(text);
  if (params.has('_row')) throw new Error('查询不支持保留参数 _row');
  const input = paramsToInput(params);
  if (Object.keys(input).length === 0) throw new Error('查询至少需要一个 Actor 输入参数');
  return input;
}

function serializeInput(input) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) params.set(key, value.join(','));
    else if (typeof value === 'object') throw new Error('不支持的嵌套查询参数');
    else params.set(key, String(value));
  }
  return params.toString();
}

function buildRef(input, row) {
  const raw = `${serializeInput(input)}&_row=${row}`;
  return `${ADAPTER}@lead=${encodeURIComponent(raw)}`;
}

function parseRef(encoded) {
  let raw;
  try {
    raw = decodeURIComponent(encoded);
  } catch {
    throw invalidRef();
  }
  const params = new URLSearchParams(raw);
  const rowText = params.get('_row');
  params.delete('_row');
  const input = paramsToInput(params);
  if (Object.keys(input).length === 0) throw invalidRef();
  if (rowText === null || !/^\d+$/.test(rowText)) throw invalidRef();
  return { input, row: Number(rowText) };
}

function textContents(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  return blocks
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text);
}

function errorText(result) {
  return textContents(result).join(' ').trim().slice(0, 500);
}

function decodeResult(result) {
  if (!result || typeof result !== 'object') throw new Error('上游空响应');
  if (result.isError) throw new Error(errorText(result) || '上游工具返回错误');
  if (result.structuredContent !== undefined) return result.structuredContent;
  const texts = textContents(result);
  for (let index = texts.length - 1; index >= 0; index -= 1) {
    try {
      return JSON.parse(texts[index]);
    } catch {
      // 继续尝试更早的文本块。
    }
  }
  throw new Error('上游未返回可解析的 JSON 数据');
}

function extractItems(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return null;
  if (Array.isArray(payload.items)) return payload.items;
  if (Array.isArray(payload.datasetItems)) return payload.datasetItems;
  if (Array.isArray(payload.data)) return payload.data;
  if (payload.data && Array.isArray(payload.data.items)) return payload.data.items;
  return null;
}

function callTool(input, ctx, signal) {
  return signal ? ctx.mcp.call(SOURCE, input, { signal }) : ctx.mcp.call(SOURCE, input);
}

async function readLeads(input, ctx, signal) {
  const result = await callTool(input, ctx, signal);
  const payload = decodeResult(result);
  const items = extractItems(payload);
  if (!items) throw new Error('无法识别上游响应中的线索列表');
  return items;
}

function resultLimit(options, total) {
  const requested = options?.recallLimit;
  if (typeof requested !== 'number' || !Number.isFinite(requested) || requested <= 0) return total;
  return Math.min(total, Math.floor(requested));
}

function candidateText(item) {
  const json = JSON.stringify(item);
  const body = json === undefined ? String(item) : json;
  return `UK company lead: ${body.slice(0, 1200)}`;
}

async function runSearch(query, options, ctx) {
  const input = parseQuery(query);
  const items = await readLeads(input, ctx, options?.signal);
  const limit = resultLimit(options, items.length);
  return items.slice(0, limit).map((item, index) => ({
    ref: buildRef(input, index),
    text: candidateText(item),
  }));
}

export async function resolve(address, { signal }, ctx) {
  const match = /^lead=(.+)$/.exec(address);
  if (!match) throw invalidRef();
  let parsed;
  try {
    parsed = parseRef(match[1]);
  } catch {
    throw invalidRef();
  }
  let items;
  try {
    items = await readLeads(parsed.input, ctx, signal);
  } catch (error) {
    if (isAuthError(error)) {
      throw Object.assign(new Error(`读取上游需要 Apify 授权：${error.message}`), {
        code: 'OBJECT_AUTH_REQUIRED',
      });
    }
    throw error;
  }
  if (parsed.row >= items.length) throw notFound('指定线索行不存在');
  return {
    type: 'lead',
    data: {
      item: items[parsed.row],
      index: parsed.row,
      input: parsed.input,
    },
  };
}

export const engine = {
  id: `gateway.search:${ADAPTER}`,
  group: 'gateway.search',
  name: ADAPTER,
  displayName: 'UK Companies House Leads',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'maxItems=3',
        'postcode=SW1A&maxItems=3',
      ],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const results = await runSearch(query, options || {}, ctx);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: 'api',
            message: error?.message || String(error),
          },
        };
      }
    },
  },
};
