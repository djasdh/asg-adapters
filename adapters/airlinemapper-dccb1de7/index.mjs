const ADAPTER_ID = 'airlinemapper-dccb1de7';
const REF_PREFIX = `${ADAPTER_ID}@`;
const AIRPORT_RE = /^[A-Za-z]{3}$/;
const ROUTE_RE = /^[A-Z]{3}(?:-[A-Z]{3})+$/;
const AUTH_RE = /auth|sign[ -]?in|log[ -]?in|unauthor|forbidden|401|403/i;

function oneLine(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

function contentText(result) {
  if (typeof result?.content === 'string') return result.content;
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function upstreamError(result) {
  const message = oneLine(contentText(result)) || '上游工具返回错误';
  const code = AUTH_RE.test(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR';
  return Object.assign(new Error(message), { code });
}

function decodePayload(result) {
  if (result?.isError) throw upstreamError(result);
  if (result?.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = contentText(result).trim();
  if (!text) throw new Error('上游返回空响应');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游返回内容不是 JSON');
  }
}

async function callUpstream(ctx, tool, args, signal) {
  const result = await ctx.mcp.call(tool, args, { signal });
  return decodePayload(result);
}

function isObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function addEntry(key, value, out) {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    entriesOf(value, out);
    return;
  }
  out.push({ key, value });
  entriesOf(value, out);
}

function entriesOf(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) addEntry(null, item, out);
    return out;
  }
  for (const [key, value] of Object.entries(node)) addEntry(key, value, out);
  return out;
}

function codeOf(record) {
  if (!isObject(record)) return null;
  for (const key of ['iata', 'iata_code', 'code', 'airport_code', 'airport']) {
    const value = record[key];
    if (typeof value === 'string' && AIRPORT_RE.test(value.trim())) {
      return value.trim().toUpperCase();
    }
  }
  return null;
}

function deriveAirport(key, record) {
  const code = codeOf(record);
  if (code) return code;
  if (typeof key !== 'string' || !AIRPORT_RE.test(key)) return null;
  return key.toUpperCase();
}

function normalizeRoute(value) {
  return String(value).trim().toUpperCase().replace(/\s*-\s*/g, '-');
}

function routeOf(record) {
  if (!isObject(record)) return null;
  for (const key of ['route', 'route_code', 'pair', 'name', 'input']) {
    if (typeof record[key] !== 'string') continue;
    const route = normalizeRoute(record[key]);
    if (ROUTE_RE.test(route)) return route;
  }
  return null;
}

function deriveRoute(key, record) {
  const route = routeOf(record);
  if (route) return route;
  if (typeof key !== 'string') return null;
  const candidate = normalizeRoute(key);
  return ROUTE_RE.test(candidate) ? candidate : null;
}

function findRecord(payload, wanted, derive) {
  if (isObject(payload) && derive(null, payload) === wanted) return payload;
  for (const entry of entriesOf(payload)) {
    if (Array.isArray(entry.value)) continue;
    if (derive(entry.key, entry.value) === wanted) return entry.value;
  }
  return null;
}

function pick(record, keys) {
  for (const key of keys) {
    const value = record?.[key];
    if (typeof value === 'string' || typeof value === 'number') {
      const text = oneLine(value);
      if (text) return text;
    }
  }
  return '';
}

function compact(record) {
  try {
    return JSON.stringify(record);
  } catch {
    return '';
  }
}

function airportText(code, record) {
  const parts = [
    pick(record, ['name', 'airport_name']),
    pick(record, ['city', 'city_name']),
    pick(record, ['country', 'country_name']),
    pick(record, ['continent'])
  ].filter(Boolean);
  const detail = parts.length ? parts.join(' · ') : compact(record);
  return oneLine(`${code} · ${detail}`);
}

function airportCandidates(payload, limit) {
  const out = [];
  const seen = new Set();
  const add = (key, record) => {
    const code = deriveAirport(key, record);
    if (!code || seen.has(code) || out.length >= limit) return;
    seen.add(code);
    out.push({ ref: `${REF_PREFIX}airport=${code}`, text: airportText(code, record) });
  };
  add(null, payload);
  for (const entry of entriesOf(payload)) {
    if (!Array.isArray(entry.value)) add(entry.key, entry.value);
  }
  return out;
}

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function notFound(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_NOT_FOUND' });
}

async function readAirport(code, signal, ctx) {
  if (!AIRPORT_RE.test(code)) throw invalidRef('机场代码必须是三个字母');
  const wanted = code.toUpperCase();
  const payload = await callUpstream(ctx, 'lookup_airports', { codes: [wanted] }, signal);
  const record = findRecord(payload, wanted, deriveAirport);
  if (!record) throw notFound(`未找到机场 ${wanted}`);
  return { type: 'airport', data: { ...record, code: wanted } };
}

async function readRoute(route, signal, ctx) {
  const wanted = normalizeRoute(route);
  if (!ROUTE_RE.test(wanted)) throw invalidRef('航线必须由至少两个三字母 IATA 代码组成');
  const payload = await callUpstream(ctx, 'measure_routes', { routes: [wanted] }, signal);
  const record = findRecord(payload, wanted, deriveRoute);
  if (!record) throw notFound(`未找到航线 ${wanted}`);
  return { type: 'route', data: { ...record, route: wanted } };
}

export async function resolve(address, { signal } = {}, ctx) {
  try {
    const value = typeof address === 'string' ? address.trim() : '';
    if (value.startsWith('airport=')) return await readAirport(value.slice(8), signal, ctx);
    if (value.startsWith('route=')) return await readRoute(value.slice(6), signal, ctx);
    throw invalidRef('未知对象地址');
  } catch (error) {
    if (typeof error?.code === 'string' && error.code.startsWith('OBJECT_')) throw error;
    const message = oneLine(error?.message || '读取失败');
    const code = AUTH_RE.test(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR';
    throw Object.assign(new Error(message), { code });
  }
}

function searchLimit(options) {
  const raw = Number(options?.recallLimit);
  if (!Number.isInteger(raw)) return 10;
  return Math.min(25, Math.max(1, raw));
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'airlinemapper 机场搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Lisbon', 'Heathrow', 'Japan']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const text = typeof query === 'string' ? query.trim() : '';
        if (!text) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'api', message: '查询不能为空' }
          };
        }
        const limit = searchLimit(options);
        const payload = await callUpstream(
          ctx,
          'search_airports',
          { query: text, limit },
          options?.signal
        );
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: airportCandidates(payload, limit)
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: oneLine(error?.message || '搜索失败') }
        };
      }
    }
  }
};
