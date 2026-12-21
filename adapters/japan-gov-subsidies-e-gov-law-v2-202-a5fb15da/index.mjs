const ADAPTER_ID = 'japan-gov-subsidies-e-gov-law-v2-202-a5fb15da';
const TOOL = 'search_japan_laws_egov';
const ADDRESS_PREFIX = 'law=';
const LIST_KEYS = ['items', 'laws', 'results', 'data', 'records'];
const TITLE_KEYS = ['law_title', 'lawTitle', 'title', 'name', 'law_name', 'lawName'];
const ID_KEYS = ['law_id', 'lawId', 'law_num', 'lawNum', 'id'];

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function decodePart(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function isObj(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isScalar(value) {
  return value != null && typeof value !== 'object';
}

function oneLine(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

function responseText(response) {
  if (!response || !Array.isArray(response.content)) return '';
  const part = response.content.find(item => item && typeof item.text === 'string');
  return part ? part.text : '';
}

function parseResponse(response) {
  if (response && response.isError) {
    throw fail(responseText(response) || '上游读取失败', 'OBJECT_UNAVAILABLE');
  }
  const structured = response && response.structuredContent;
  if (structured != null) return structured;
  const text = responseText(response);
  if (!text) throw fail('上游返回空响应', 'OBJECT_UNAVAILABLE');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function objectsOnly(list) {
  return list.filter(isObj);
}

function looksLikeLaw(value) {
  return TITLE_KEYS.concat(ID_KEYS).some(key => value[key] != null);
}

function findLaws(payload) {
  if (Array.isArray(payload)) return objectsOnly(payload);
  if (!isObj(payload)) return null;
  for (const key of LIST_KEYS) {
    const value = payload[key];
    if (Array.isArray(value)) return objectsOnly(value);
  }
  if (isObj(payload.data)) return findLaws(payload.data);
  if (looksLikeLaw(payload)) return [payload];
  return null;
}

function parseAddress(address) {
  if (typeof address !== 'string' || !address.startsWith(ADDRESS_PREFIX)) {
    throw fail('未知地址，应为 law=<关键词>[&id=<法令ID>]', 'OBJECT_INVALID_REF');
  }
  const segments = address.slice(ADDRESS_PREFIX.length).split('&');
  const query = decodePart(segments[0] || '').trim();
  if (!query) throw fail('缺少法令检索关键词', 'OBJECT_INVALID_REF');
  const idSegment = segments.slice(1).find(segment => segment.startsWith('id='));
  const id = idSegment ? decodePart(idSegment.slice(3)).trim() : '';
  return { query, id };
}

function pickTitle(entry) {
  for (const key of TITLE_KEYS) {
    if (typeof entry[key] === 'string' && entry[key].trim()) return [key, entry[key].trim()];
  }
  return null;
}

function scalarPairs(entry, skipKey) {
  return Object.entries(entry).filter(([key, value]) => key !== skipKey && isScalar(value));
}

function pairText([key, value]) {
  return `${key}: ${String(value)}`;
}

function summarize(entry, fallback) {
  if (!isObj(entry)) return oneLine(String(entry ?? fallback ?? '')).slice(0, 1200);
  const primary = pickTitle(entry);
  const skipKey = primary ? primary[0] : null;
  const head = primary ? pairText(primary) : '';
  const body = scalarPairs(entry, skipKey).map(pairText).join('; ');
  const text = [head, body].filter(Boolean).join('; ');
  return oneLine(text || fallback || '').slice(0, 1200);
}

function extractId(entry) {
  for (const key of ID_KEYS) {
    const value = entry[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number') return String(value);
  }
  return '';
}

function makeRef(query, id) {
  const base = `${ADAPTER_ID}@${ADDRESS_PREFIX}${encodeURIComponent(query)}`;
  return id ? `${base}&id=${encodeURIComponent(id)}` : base;
}

function toResult(entry, query) {
  return {
    ref: makeRef(query, extractId(entry)),
    text: summarize(entry, query),
  };
}

function clampLimit(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return 5;
  return Math.min(20, Math.max(1, Math.round(numeric)));
}

export async function resolve(address, options, ctx) {
  const { query, id } = parseAddress(address);
  const limit = id ? 20 : 5;
  const payload = parseResponse(await ctx.mcp.call(TOOL, { q: query, limit }));
  const laws = findLaws(payload);
  if (!laws || laws.length === 0) throw fail('未找到相关法令', 'OBJECT_NOT_FOUND');
  const hit = id ? laws.find(entry => JSON.stringify(entry).includes(id)) : laws[0];
  if (!hit) throw fail('未找到指定法令', 'OBJECT_NOT_FOUND');
  return { type: 'law', data: hit };
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: 'japan-gov-law',
  displayName: '日本 e-Gov 法令标题检索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['労働安全衛生法'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      const q = typeof query === 'string' ? query.trim() : '';
      if (!q) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: { kind: 'validation', message: '查询关键词不能为空' },
        };
      }
      try {
        const limit = clampLimit(options && options.recallLimit);
        const payload = parseResponse(await ctx.mcp.call(TOOL, { q, limit }));
        const laws = findLaws(payload) || [];
        const results = laws.slice(0, limit).map(entry => toResult(entry, q));
        return { ok: true, latencyMs: Date.now() - startedAt, results };
      } catch (error) {
        const message = error && error.message ? error.message : String(error);
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: { kind: 'api', message },
        };
      }
    },
  },
};
