const ADAPTER = 'kildeverk-aad5b632';
const ENGINE_NAME = 'kildeverk';
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 25;

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function invalidRef() {
  return fail('无法解析的对象地址', 'OBJECT_INVALID_REF');
}

function mapCode(message) {
  if (/not found|notfound|unknown|不存在|未找到|404/i.test(message)) return 'OBJECT_NOT_FOUND';
  if (/429|rate.?limit|for mange/i.test(message)) return 'OBJECT_RATE_LIMITED';
  return 'OBJECT_UPSTREAM_ERROR';
}

function errorText(result) {
  const item = Array.isArray(result?.content)
    ? result.content.find((part) => part?.type === 'text')
    : null;
  return String(item?.text || '').replace(/\s+/g, ' ').trim().slice(0, 400);
}

function parseResult(result) {
  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object' && Object.keys(structured).length > 0) {
    return structured;
  }
  const item = Array.isArray(result?.content)
    ? result.content.find((part) => part?.type === 'text')
    : null;
  const text = typeof item?.text === 'string' ? item.text : '';
  if (!text.trim()) throw fail('上游返回为空', 'OBJECT_UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游返回不是合法 JSON', 'OBJECT_UPSTREAM_ERROR');
  }
}

async function callTool(ctx, source, args) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    const message = String(error?.message || '上游调用异常').replace(/\s+/g, ' ').slice(0, 300);
    throw fail(message, mapCode(message));
  }
  if (result?.isError) {
    const message = errorText(result) || '上游工具调用失败';
    throw fail(message, mapCode(message));
  }
  return parseResult(result);
}

async function callAny(ctx, source, variants) {
  let lastError;
  for (const args of variants) {
    try {
      return await callTool(ctx, source, args);
    } catch (error) {
      lastError = error;
      if (error?.code === 'OBJECT_RATE_LIMITED') break;
    }
  }
  throw lastError || fail('上游调用失败', 'OBJECT_UPSTREAM_ERROR');
}

function parseAddress(type, address) {
  const prefix = `${type}=`;
  if (typeof address !== 'string' || !address.startsWith(prefix)) throw invalidRef();
  const raw = address.slice(prefix.length);
  if (!raw) throw invalidRef();
  try {
    return decodeURIComponent(raw);
  } catch {
    throw invalidRef();
  }
}

function parseCoords(address) {
  const raw = parseAddress('weather', address).trim();
  const match = /^(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)$/.exec(raw);
  if (!match) throw invalidRef();
  const lat = Number(match[1]);
  const lon = Number(match[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    throw invalidRef();
  }
  return { lat, lon };
}

function ensureObject(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || Object.keys(payload).length === 0) {
    throw fail('上游未返回该对象', 'OBJECT_NOT_FOUND');
  }
  return payload;
}

function idRef(type, id) {
  return `${ADAPTER}@${type}=${encodeURIComponent(id)}`;
}

function oneLine(text, max = 300) {
  return String(text).replace(/\s+/g, ' ').trim().slice(0, max);
}

function clampLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 1) return DEFAULT_LIMIT;
  return Math.min(Math.floor(number), MAX_LIMIT);
}

function pickString(row, keys) {
  if (!row || typeof row !== 'object') return '';
  for (const key of keys) {
    const value = row[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return '';
}

function firstArray(target, keys) {
  if (!target || typeof target !== 'object') return null;
  for (const key of keys) {
    if (Array.isArray(target[key])) return target[key];
  }
  return null;
}

function extractList(payload) {
  if (Array.isArray(payload)) return payload;
  const direct = firstArray(payload, ['results', 'items', 'hits', 'laws', 'stops', 'departures', 'data']);
  if (direct) return direct;
  const nested = firstArray(payload?.data, ['results', 'items', 'hits']);
  return nested || [];
}

function toCandidates(rows, idKeys, titleKeys, type, label, limit) {
  const out = [];
  for (const row of rows) {
    const id = pickString(row, idKeys);
    if (!id) continue;
    const title = pickString(row, titleKeys) || id;
    const detail = pickString(row, ['summary', 'description', 'snippet', 'excerpt']);
    const suffix = detail && detail !== title ? ` — ${detail}` : '';
    out.push({ ref: idRef(type, id), text: oneLine(`${label}：${title}${suffix}`) });
    if (out.length >= limit) break;
  }
  return out;
}

async function resolveLaw(address, ctx) {
  const id = parseAddress('law', address);
  const payload = await callAny(ctx, 'kildeverk_law_get', [{ id }, { slug: id }]);
  return { type: 'law', data: ensureObject(payload) };
}

async function resolveWeather(address, ctx) {
  const { lat, lon } = parseCoords(address);
  const payload = await callAny(ctx, 'kildeverk_weather_forecast', [{ lat, lon }]);
  return { type: 'weather', data: ensureObject(payload) };
}

async function resolveTransit(address, ctx) {
  const stopId = parseAddress('transit', address);
  const payload = await callAny(ctx, 'kildeverk_transit_departures', [
    { stop_id: stopId },
    { stopPlaceId: stopId },
    { id: stopId },
  ]);
  return { type: 'transit', data: ensureObject(payload) };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw invalidRef();
  if (address.startsWith('law=')) return resolveLaw(address, ctx);
  if (address.startsWith('weather=')) return resolveWeather(address, ctx);
  if (address.startsWith('transit=')) return resolveTransit(address, ctx);
  throw invalidRef();
}

async function searchLaws(query, limit, ctx) {
  const payload = await callAny(ctx, 'kildeverk_law_search', [{ query }, { q: query }]);
  const idKeys = ['id', 'slug', 'lovdataId', 'identifier', 'key'];
  const titleKeys = ['title', 'name', 'heading', 'summary'];
  return toCandidates(extractList(payload), idKeys, titleKeys, 'law', '法律', limit);
}

async function searchStops(query, limit, ctx) {
  const payload = await callAny(ctx, 'kildeverk_transit_search', [{ query }, { q: query }]);
  const idKeys = ['stop_id', 'stopId', 'stopPlaceId', 'stop_place_id', 'id', 'code'];
  const titleKeys = ['name', 'label', 'title', 'summary'];
  return toCandidates(extractList(payload), idKeys, titleKeys, 'transit', '交通站点', limit);
}

async function collect(query, limit, ctx) {
  const settled = await Promise.allSettled([
    searchLaws(query, limit, ctx),
    searchStops(query, limit, ctx),
  ]);
  const results = [];
  const errors = [];
  for (const item of settled) {
    if (item.status === 'fulfilled') results.push(...item.value);
    else errors.push(item.reason);
  }
  if (results.length === 0 && errors.length > 0) throw errors[0];
  return results.slice(0, limit);
}

export const engine = {
  id: `gateway.search:${ENGINE_NAME}`,
  group: 'gateway.search',
  name: ENGINE_NAME,
  displayName: 'Kildeverk 挪威公共数据搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['straffeloven', 'Oslo S'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const text = String(query ?? '').trim();
      if (!text) {
        return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message: '查询不能为空' } };
      }
      const limit = clampLimit(options?.recallLimit);
      try {
        const results = await collect(text, limit, ctx);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        const message = String(error?.message || '搜索失败').replace(/\s+/g, ' ').slice(0, 300);
        return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message } };
      }
    },
  },
};
