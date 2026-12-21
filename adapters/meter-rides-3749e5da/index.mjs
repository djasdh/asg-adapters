const ADAPTER_ID = 'meter-rides-3749e5da';
const REF_PREFIX = `${ADAPTER_ID}@`;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function invalidRef(message = '未知地址') {
  throw Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function isUuid(value) {
  return typeof value === 'string' && UUID_RE.test(value);
}

function normalizeText(parts) {
  return parts
    .filter((part) => typeof part === 'string' && part.trim())
    .map((part) => part.trim().replace(/\s+/g, ' '))
    .join(' · ');
}

function responseText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function toolError(result) {
  const message = responseText(result) || '上游读取失败';
  const lower = message.toLowerCase();
  if (/unauthor|auth|forbidden|permission|401|403/.test(lower)) {
    return Object.assign(new Error(message), { code: 'OBJECT_AUTH_REQUIRED' });
  }
  if (/not found|not_found|404/.test(lower)) {
    return Object.assign(new Error(message), { code: 'OBJECT_NOT_FOUND' });
  }
  return Object.assign(new Error(message), { code: 'UPSTREAM_ERROR' });
}

function payloadOf(result) {
  if (result?.isError) throw toolError(result);
  if (result?.structuredContent != null) return result.structuredContent;
  const text = responseText(result);
  if (!text) throw new Error('上游未返回数据');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游返回内容不是合法 JSON');
  }
}

async function readTool(ctx, tool, args, signal) {
  const result = await ctx.mcp.call(tool, args, signal ? { signal } : undefined);
  return payloadOf(result);
}

function listOf(data, keys) {
  if (Array.isArray(data)) return data;
  if (data && typeof data === 'object') {
    for (const key of keys) {
      if (Array.isArray(data[key])) return data[key];
    }
  }
  throw new Error('上游列表结构不符合预期');
}

function nextCursorOf(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const cursor = data.next_cursor ?? data.nextCursor ?? data.pagination?.next_cursor;
  return typeof cursor === 'string' && cursor ? cursor : null;
}

function idOf(record) {
  if (!record || typeof record !== 'object') return null;
  for (const key of ['id', 'fleet_id', 'booking_id']) {
    if (isUuid(record[key])) return record[key];
  }
  return null;
}

function fleetRef(id) {
  return `${REF_PREFIX}fleet=${id}`;
}

function bookingRef(id) {
  return `${REF_PREFIX}booking=${id}`;
}

function bookingsRef(fleetId, cursor) {
  const base = `${REF_PREFIX}bookings=fleet:${fleetId}`;
  return cursor ? `${base}&cursor=${encodeURIComponent(cursor)}` : base;
}

function bookingText(row, id) {
  const text = normalizeText([
    row?.status,
    row?.scheduled_time ?? row?.scheduled_at,
    row?.pickup_address ?? row?.pickup?.address,
    row?.dropoff_address ?? row?.dropoff?.address,
    row?.ride_option_name ?? row?.ride_option?.name
  ]);
  return text || `预约 ${id}`;
}

function resolveFleet(address, signal, ctx) {
  const match = /^fleet=([^&]+)$/.exec(address);
  if (!match || !isUuid(match[1])) invalidRef();
  const id = match[1];
  return readTool(ctx, 'get_fleet', { fleet_id: id }, signal).then((data) => {
    if (!data || typeof data !== 'object') throw new Error('车队数据格式不符合预期');
    return {
      type: 'fleet',
      data,
      links: {
        bookings: {
          ref: bookingsRef(id),
          text: '该车队的预约集合'
        }
      }
    };
  });
}

function resolveBooking(address, signal, ctx) {
  const match = /^booking=([^&]+)$/.exec(address);
  if (!match || !isUuid(match[1])) invalidRef();
  return readTool(ctx, 'get_booking', { booking_id: match[1] }, signal).then((data) => {
    if (!data || typeof data !== 'object') throw new Error('预约数据格式不符合预期');
    return { type: 'booking', data };
  });
}

function decodeCursor(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    invalidRef('预约集合游标格式无效');
  }
}

function toBookingItem(row) {
  const id = idOf(row);
  if (!id) return null;
  return { ref: bookingRef(id), text: bookingText(row, id) };
}

function resolveBookings(address, signal, ctx) {
  const match = /^bookings=fleet:([^&]+)(?:&cursor=([^&]+))?$/.exec(address);
  if (!match || !isUuid(match[1])) invalidRef();
  const fleetId = match[1];
  const cursor = match[2] ? decodeCursor(match[2]) : null;
  const args = { fleet_id: fleetId, limit: 50 };
  if (cursor) args.cursor = cursor;
  return readTool(ctx, 'list_bookings', args, signal).then((data) => {
    const rows = listOf(data, ['items', 'bookings', 'results']);
    const items = rows.map(toBookingItem).filter(Boolean);
    const links = {};
    const next = nextCursorOf(data);
    if (next) {
      links.next = {
        ref: bookingsRef(fleetId, next),
        text: '下一页预约'
      };
    }
    return { type: 'bookings', data: { items }, links };
  });
}

export async function resolve(address, { signal } = {}, ctx) {
  if (typeof address !== 'string') invalidRef();
  if (address.startsWith('fleet=')) return resolveFleet(address, signal, ctx);
  if (address.startsWith('booking=')) return resolveBooking(address, signal, ctx);
  if (address.startsWith('bookings=')) return resolveBookings(address, signal, ctx);
  invalidRef();
}

function fleetSummaryParts(fleet) {
  return [
    fleet?.name,
    fleet?.display_name,
    fleet?.city,
    fleet?.country,
    fleet?.country_iso_code,
    fleet?.currency,
    fleet?.currency_iso_code,
    fleet?.timezone
  ]
    .filter((part) => typeof part === 'string' && part.trim())
    .map((part) => part.trim().replace(/\s+/g, ' '));
}

function fleetCandidate(fleet) {
  const id = idOf(fleet);
  if (!id) return null;
  const parts = fleetSummaryParts(fleet);
  const text = parts.join(' · ') || `车队 ${id}`;
  return {
    ref: fleetRef(id),
    text,
    haystack: parts.join(' ').toLowerCase()
  };
}

function searchLimit(value) {
  const number = Math.trunc(Number(value));
  if (!Number.isFinite(number) || number < 1) return 10;
  return Math.min(number, 50);
}

export const engine = {
  id: 'gateway.search:meter-rides-3749e5da',
  group: 'gateway.search',
  name: 'meter-rides-3749e5da',
  displayName: 'Meter Rides 车队搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Austin', '机场接送', 'USD']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const text = String(query ?? '').trim();
        if (!text) throw new Error('查询不能为空');
        if (options?.signal?.aborted) throw new Error('搜索已取消');
        const data = await readTool(
          ctx,
          'list_fleets',
          { limit: 100 },
          options?.signal
        );
        const fleets = listOf(data, ['items', 'fleets', 'results']);
        const tokens = text.toLowerCase().split(/\s+/).filter(Boolean);
        const results = fleets
          .map(fleetCandidate)
          .filter(Boolean)
          .filter((item) => tokens.every((token) => item.haystack.includes(token)))
          .slice(0, searchLimit(options?.recallLimit))
          .map((item) => ({ ref: item.ref, text: item.text }));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: 'api',
            message: error instanceof Error ? error.message : String(error)
          }
        };
      }
    }
  }
};
