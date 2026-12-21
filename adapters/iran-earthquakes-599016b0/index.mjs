const ADAPTER = 'iran-earthquakes-599016b0';
const SOURCES = new Set(['usgs', 'emsc', 'irsc']);

function fail(message, code) {
  const err = new Error(message);
  if (code) err.code = code;
  return err;
}

function invalidAddress() {
  return fail('未知或无效的地震地址', 'OBJECT_INVALID_REF');
}

function clean(value) {
  return value === undefined || value === null ? '' : String(value).replace(/\s+/g, ' ').trim();
}

function textOf(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function readResult(result, label) {
  if (result?.isError) {
    const message = textOf(result) || `${label}调用失败`;
    const code = /not\s*found|no\s+such|404|不存在|未找到/i.test(message)
      ? 'OBJECT_NOT_FOUND'
      : 'UPSTREAM_ERROR';
    throw fail(message, code);
  }
  if (result?.structuredContent !== undefined && result?.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = textOf(result);
  if (!text) throw fail(`${label}未返回内容`, 'UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    throw fail(`${label}返回了非 JSON 内容`, 'UPSTREAM_ERROR');
  }
}

function eventsOf(data) {
  if (Array.isArray(data)) return data;
  const keys = ['events', 'items', 'earthquakes', 'results', 'quakes', 'data', 'result'];
  for (const key of keys) {
    if (Array.isArray(data?.[key])) return data[key];
  }
  throw fail('上游响应中缺少地震列表', 'UPSTREAM_ERROR');
}

function eventOf(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return data;
  for (const key of ['event', 'earthquake', 'item', 'data']) {
    const value = data[key];
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  }
  return data;
}

function sourceOf(event, fallback) {
  const raw = String(event?.source ?? event?.provider ?? fallback ?? 'usgs').toLowerCase();
  if (SOURCES.has(raw)) return raw;
  return SOURCES.has(fallback) ? fallback : 'usgs';
}

function idOf(event) {
  const id = event?.id ?? event?.event_id ?? event?.quake_id;
  if (id === undefined || id === null || String(id).trim() === '') {
    throw fail('地震记录缺少 ID', 'UPSTREAM_ERROR');
  }
  return String(id).trim();
}

function refOf(event, fallbackSource) {
  const source = sourceOf(event, fallbackSource);
  return `${ADAPTER}@earthquake=${source}:${encodeURIComponent(idOf(event))}`;
}

function formatEvent(event, fallbackSource) {
  const source = sourceOf(event, fallbackSource);
  const mag = event?.magnitude ?? event?.mag ?? event?.mag_value;
  const place = clean(event?.place ?? event?.location ?? event?.region ?? event?.province ?? '未知地点');
  const time = clean(event?.time_tehran ?? event?.time_utc ?? event?.time ?? event?.date ?? '');
  const depth = event?.depth_km ?? event?.depth;
  const parts = [`[${source}]`];
  if (mag !== undefined && mag !== null) parts.push(`M${mag}`);
  parts.push(place);
  if (time) parts.push(time);
  if (depth !== undefined && depth !== null) parts.push(`深${depth}km`);
  return parts.join(' ');
}

async function fetchList(sourceKey, args, ctx) {
  const result = await ctx.mcp.call(sourceKey, args);
  return eventsOf(readResult(result, '地震列表'));
}

function collectionItems(events, source) {
  return events.map((event) => ({
    ref: refOf(event, source),
    text: formatEvent(event, source),
  }));
}

function latestArgs(source, limit) {
  return limit === undefined ? { source } : { source, limit };
}

function significantArgs(source, days) {
  return { source, days: days ?? 30 };
}

async function resolveCollection(address, ctx) {
  const match = /^earthquakes=(latest|significant):(usgs|emsc|irsc)(?::(\d+))?$/.exec(address);
  if (!match) throw invalidAddress();
  const [, kind, source, rawNumber] = match;
  const number = rawNumber === undefined ? undefined : Number(rawNumber);
  if (number !== undefined && (!Number.isInteger(number) || number < 1)) throw invalidAddress();
  const events = kind === 'latest'
    ? await fetchList('iran_quake_latest', latestArgs(source, number), ctx)
    : await fetchList('iran_quake_significant', significantArgs(source, number), ctx);
  return { type: 'earthquakes', data: { items: collectionItems(events, source) } };
}

async function resolveEarthquake(address, ctx) {
  const match = /^earthquake=(usgs|emsc|irsc):([^\s]+)$/.exec(address);
  if (!match) throw invalidAddress();
  let source = match[1];
  let id;
  try {
    id = decodeURIComponent(match[2]);
  } catch {
    throw invalidAddress();
  }
  if (id === 'latest') {
    const events = await fetchList('iran_quake_latest', { source }, ctx);
    if (!events.length) throw fail('当前没有可用的最新地震记录', 'OBJECT_NOT_FOUND');
    const first = events[0];
    id = idOf(first);
    source = sourceOf(first, source);
  }
  const result = await ctx.mcp.call('iran_quake_detail', { source, id });
  const event = eventOf(readResult(result, '地震详情'));
  if (!event || typeof event !== 'object') throw fail('地震详情为空', 'OBJECT_NOT_FOUND');
  return { type: 'earthquake', data: event };
}

async function resolveStats(address, ctx) {
  const match = /^stats=(usgs|emsc|irsc):(\d+)$/.exec(address);
  if (!match) throw invalidAddress();
  const days = Number(match[2]);
  if (!Number.isInteger(days) || days < 1) throw invalidAddress();
  const result = await ctx.mcp.call('iran_quake_stats', { source: match[1], days });
  const data = readResult(result, '地震统计');
  if (!data || typeof data !== 'object') throw fail('地震统计为空', 'UPSTREAM_ERROR');
  return { type: 'stats', data };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw invalidAddress();
  if (address.startsWith('earthquakes=')) return resolveCollection(address, ctx);
  if (address.startsWith('earthquake=')) return resolveEarthquake(address, ctx);
  if (address.startsWith('stats=')) return resolveStats(address, ctx);
  throw invalidAddress();
}

function clampLimit(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1) return 10;
  return Math.min(Math.floor(n), 50);
}

export const engine = {
  id: 'gateway.search:iran-earthquakes-599016b0',
  group: 'gateway.search',
  name: 'iran-earthquakes',
  displayName: '伊朗地震',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Kerman', 'Tehran', 'Hormozgan'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      try {
        const place = clean(query);
        if (!place) {
          return {
            ok: false,
            latencyMs: Date.now() - startedAt,
            error: { kind: 'api', message: '查询词不能为空' },
          };
        }
        const limit = clampLimit(options?.recallLimit);
        const result = await ctx.mcp.call('iran_quake_search', { source: 'usgs', place, limit });
        const events = eventsOf(readResult(result, '地震搜索'));
        const results = events.map((event) => ({
          ref: refOf(event, 'usgs'),
          text: formatEvent(event, 'usgs'),
        }));
        return { ok: true, latencyMs: Date.now() - startedAt, results };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: { kind: 'api', message: clean(err?.message) || '搜索失败' },
        };
      }
    },
  },
};
