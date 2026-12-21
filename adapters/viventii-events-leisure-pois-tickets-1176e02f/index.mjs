const ADAPTER = 'viventii-events-leisure-pois-tickets-1176e02f';
const SRC = {
  details: 'viventii_details',
  tickets: 'viventii_event_tickets',
  discover: 'viventii_discover'
};
const MAX_DEPTH = 5;

const DETAIL_KEYS = {
  event: ['event', 'eventDetails', 'data'],
  place: ['place', 'poi', 'venue', 'placeDetails', 'data']
};
const LIST_KEYS = new Set([
  'events', 'results', 'items', 'recommendations', 'activities',
  'places', 'pois', 'venues', 'locations', 'suggestions',
  'highlights', 'entries', 'list', 'data'
]);
const PLACE_HINTS = new Set(['places', 'pois', 'venues', 'locations']);
const ID_KEYS = ['id', 'eventId', 'event_id', 'placeId', 'place_id', 'slug', 'uuid'];
const TITLE_KEYS = ['title', 'name', 'eventName', 'event_name', 'displayName', 'label'];
const VENUE_KEYS = ['venueName', 'venue_name', 'venue', 'locationName', 'location'];
const CITY_KEYS = ['city', 'cityName', 'city_name', 'town'];
const DATE_KEYS = ['startDate', 'start_date', 'date', 'startTime', 'start_time', 'nextOccurrence', 'next_occurrence'];
const DESC_KEYS = ['shortDescription', 'short_description', 'description', 'summary', 'subtitle'];

const AUTH_RE = /401|403|unauthori[sz]ed|forbidden|auth|token|login|anmeld/i;
const NOT_FOUND_RE = /404|not found|not_found|nicht gefunden|unknown event|unknown place/i;

function fail(message, code = 'OBJECT_INVALID_REF') {
  throw Object.assign(new Error(message), { code });
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function oneLine(value, max = 200) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? text.slice(0, max - 1) + '…' : text;
}

function errorMessage(value) {
  if (typeof value === 'string') return value;
  if (value && typeof value.message === 'string') return value.message;
  return '上游返回错误';
}

function errorCode(message) {
  if (!message) return 'UPSTREAM_ERROR';
  if (AUTH_RE.test(message)) return 'OBJECT_AUTH_REQUIRED';
  if (NOT_FOUND_RE.test(message)) return 'OBJECT_NOT_FOUND';
  return 'UPSTREAM_ERROR';
}

function textOf(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    fail('上游返回非 JSON 内容', 'UPSTREAM_INVALID_RESPONSE');
  }
}

function dataOf(result) {
  const structured = result?.structuredContent;
  if (structured != null) {
    return typeof structured === 'string' ? parseJson(structured) : structured;
  }
  const text = textOf(result);
  if (!text) fail('上游未返回内容', 'OBJECT_NOT_FOUND');
  return parseJson(text);
}

async function call(source, args, ctx, signal) {
  if (signal?.aborted) throw Object.assign(new Error('请求已取消'), { code: 'ABORTED' });
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    if (error?.code) throw error;
    fail(`上游调用失败：${errorMessage(error)}`, 'UPSTREAM_ERROR');
  }
  if (result?.isError) {
    const message = textOf(result) || '上游工具返回错误';
    fail(message, errorCode(message));
  }
  return dataOf(result);
}

function assertRecord(value) {
  if (!isRecord(value)) fail('未找到对象', 'OBJECT_NOT_FOUND');
}

function assertNoError(payload) {
  if (payload.error || payload.success === false) {
    const message = errorMessage(payload.error ?? payload.message);
    fail(message, errorCode(message));
  }
}

function firstPresent(record, keys, fallback) {
  for (const key of keys) {
    if (key in record) return record[key];
  }
  return fallback;
}

function extractDetail(type, payload) {
  assertRecord(payload);
  assertNoError(payload);
  const candidate = firstPresent(payload, DETAIL_KEYS[type], payload);
  if (Array.isArray(candidate)) return { items: candidate };
  if (!isRecord(candidate) || !Object.keys(candidate).length) {
    fail('未找到对象', 'OBJECT_NOT_FOUND');
  }
  return candidate;
}

function extractTickets(payload) {
  assertRecord(payload);
  assertNoError(payload);
  if (payload.tickets === null || payload.ticket === null) {
    fail('未找到票务信息', 'OBJECT_NOT_FOUND');
  }
  return payload;
}

function decodeId(raw) {
  let id;
  try {
    id = decodeURIComponent(raw);
  } catch {
    fail('地址编码无效');
  }
  if (!id || id.length > 1024 || /[\u0000-\u001f]/.test(id)) {
    fail('对象 ID 无效');
  }
  return id;
}

function refOf(type, id) {
  return `${ADAPTER}@${type}=${encodeURIComponent(id)}`;
}

export async function resolve(address, { signal } = {}, ctx) {
  const match = /^(event|place|ticket)=(.+)$/.exec(String(address ?? ''));
  if (!match) fail('未知地址');
  const type = match[1];
  const id = decodeId(match[2]);

  if (type === 'ticket') {
    const data = extractTickets(
      await call(SRC.tickets, { eventId: id }, ctx, signal)
    );
    return {
      type,
      data,
      links: {
        event: { ref: refOf('event', id), text: '所属活动' }
      }
    };
  }

  const data = extractDetail(
    type,
    await call(SRC.details, { id }, ctx, signal)
  );
  return { type, data };
}

function firstScalar(record, keys) {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' || typeof value === 'number') {
      const text = String(value).trim();
      if (text) return text;
    }
  }
  return '';
}

function nestedName(value) {
  if (typeof value === 'string') return value.trim();
  if (!isRecord(value)) return '';
  return firstScalar(value, ['name', 'title', 'label', 'city']);
}

function kindOf(item, hint) {
  const raw = String(item.type ?? item.kind ?? '').toLowerCase();
  if (/place|poi|venue|location/.test(raw)) return 'place';
  if (/event|concert|activity/.test(raw)) return 'event';
  return PLACE_HINTS.has(hint) ? 'place' : 'event';
}

function describe(item, title) {
  const venue = nestedName(item.venue) || firstScalar(item, VENUE_KEYS);
  const city = nestedName(item.city) || firstScalar(item, CITY_KEYS);
  const date = firstScalar(item, DATE_KEYS);
  const desc = firstScalar(item, DESC_KEYS);
  return oneLine([title, venue, city, date, desc].filter(Boolean).join(' · '), 300);
}

function candidate(item, hint) {
  if (!isRecord(item)) return null;
  const id = firstScalar(item, ID_KEYS);
  const title = firstScalar(item, TITLE_KEYS);
  if (!id || !title) return null;
  const type = kindOf(item, hint);
  return { ref: refOf(type, id), text: describe(item, title) };
}

function collectArray(items, hint, out, depth) {
  if (LIST_KEYS.has(hint)) {
    for (const item of items) {
      const entry = candidate(item, hint);
      if (entry) out.push(entry);
    }
    return;
  }
  for (const item of items) collect(item, '', out, depth + 1);
}

function visitField(key, child, out, depth) {
  const lower = key.toLowerCase();
  if (LIST_KEYS.has(lower)) {
    if (Array.isArray(child)) return collectArray(child, lower, out, depth + 1);
    return collect(child, lower, out, depth + 1);
  }
  if (child && typeof child === 'object') collect(child, '', out, depth + 1);
}

function collect(node, hint, out, depth) {
  if (depth > MAX_DEPTH) return;
  if (Array.isArray(node)) return collectArray(node, hint, out, depth);
  if (!isRecord(node)) return;
  for (const [key, child] of Object.entries(node)) {
    visitField(key, child, out, depth);
  }
}

function toResults(payload, limit) {
  const collected = [];
  collect(payload, Array.isArray(payload) ? 'results' : '', collected, 0);
  const unique = new Map();
  for (const item of collected) {
    if (!unique.has(item.ref)) unique.set(item.ref, item);
  }
  return [...unique.values()].slice(0, limit);
}

function limitOf(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 1) return 8;
  return Math.min(20, Math.floor(number));
}

export const engine = {
  id: `gateway.search:${ADAPTER}`,
  group: 'gateway.search',
  name: ADAPTER,
  displayName: 'Viventii 活动与休闲搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        '柏林这周末有什么活动？',
        '科隆今晚哪里可以听现场音乐？'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        if (typeof query !== 'string' || !query.trim()) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'invalid', message: '查询内容不能为空' }
          };
        }
        const limit = limitOf(options?.recallLimit);
        const payload = await call(
          SRC.discover,
          { query: query.trim() },
          ctx,
          options?.signal
        );
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: toResults(payload, limit)
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: 'api',
            message: oneLine(error?.message || '上游搜索失败', 300)
          }
        };
      }
    }
  }
};
