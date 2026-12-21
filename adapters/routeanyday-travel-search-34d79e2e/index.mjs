const ADAPTER_ID = 'routeanyday-travel-search-34d79e2e';
const ENGINE_ID = `gateway.search:${ADAPTER_ID}`;
const SOURCE = 'routeanyday_travel_search_34d79e2e_search_flights';
const REF_RE = /^flight=([A-Z]{3}):([A-Z]{3}):(\d{4}-\d{2}-\d{2})(?::(\d{4}-\d{2}-\d{2}|\d))?(?::(\d))?$/;

function invalidRef() {
  return Object.assign(new Error('未知或格式错误的航班地址'), { code: 'OBJECT_INVALID_REF' });
}

function isIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validateTrip(trip) {
  if (trip.origin === trip.destination) throw invalidRef();
  if (!isIsoDate(trip.departure)) throw invalidRef();
  if (trip.returnDate && (!isIsoDate(trip.returnDate) || trip.returnDate <= trip.departure)) {
    throw invalidRef();
  }
  if (trip.adults !== undefined && (trip.adults < 1 || trip.adults > 9)) {
    throw invalidRef();
  }
}

function parseFlightRef(address) {
  const match = REF_RE.exec(address);
  if (!match) throw invalidRef();

  const trip = {
    origin: match[1],
    destination: match[2],
    departure: match[3]
  };
  const extra = match[4];

  if (extra && extra.length > 3) trip.returnDate = extra;
  else if (extra) trip.adults = Number(extra);

  if (match[5]) {
    if (!extra || extra.length < 5) throw invalidRef();
    trip.adults = Number(match[5]);
  }

  validateTrip(trip);
  return trip;
}

function tripArgs(trip) {
  const args = {
    origin: trip.origin,
    destination: trip.destination,
    departure_date: trip.departure
  };
  if (trip.returnDate) args.return_date = trip.returnDate;
  if (trip.adults) args.adults = trip.adults;
  return args;
}

function parseText(text) {
  try {
    const value = JSON.parse(text);
    if (Array.isArray(value)) return { items: value };
    if (value && typeof value === 'object') return value;
    return { value };
  } catch {
    return { text };
  }
}

function extractData(result) {
  if (result?.isError) throw new Error('上游航班查询返回错误');

  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object') {
    return Array.isArray(structured) ? { items: structured } : structured;
  }

  const text = result?.content?.find?.((part) => part?.type === 'text')?.text;
  if (typeof text !== 'string' || !text.trim()) {
    throw new Error('上游未返回航班数据');
  }
  return parseText(text);
}

async function fetchFlight(trip, ctx) {
  const result = await ctx.mcp.call(SOURCE, tripArgs(trip));
  return extractData(result);
}

function buildRef(trip) {
  let address = `flight=${trip.origin}:${trip.destination}:${trip.departure}`;
  if (trip.returnDate) address += `:${trip.returnDate}`;
  if (trip.adults) address += `:${trip.adults}`;
  return `${ADAPTER_ID}@${address}`;
}

function parseFlightQuery(input) {
  const query = String(input ?? '');
  const codes = query.match(/\b[A-Z]{3}\b/g) || [];
  const dates = query.match(/\b\d{4}-\d{2}-\d{2}\b/g) || [];
  if (codes.length < 2 || dates.length < 1) {
    throw new Error('查询格式应为“出发IATA 到达IATA YYYY-MM-DD [返程日期] [成人数 adults]”');
  }

  const trip = {
    origin: codes[0],
    destination: codes[1],
    departure: dates[0]
  };
  if (dates[1]) trip.returnDate = dates[1];

  const adults = /\b([1-9])\s*(?:adults?|成人)\b/i.exec(query);
  if (adults) trip.adults = Number(adults[1]);

  validateTrip(trip);
  return trip;
}

function oneLine(data) {
  let body;
  try {
    body = JSON.stringify(data);
  } catch {
    body = String(data);
  }
  return `RouteAnyDay 航班结果 ${body}`.replace(/\s+/g, ' ').slice(0, 1800);
}

export async function resolve(address, { signal }, ctx) {
  const trip = parseFlightRef(address);
  if (signal?.aborted) throw new Error('请求已取消');
  const data = await fetchFlight(trip, ctx);
  return { type: 'flight', data };
}

export const engine = {
  id: ENGINE_ID,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'RouteAnyDay 航班搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'JFK LHR 2027-03-15',
        'JFK LHR 2027-03-15 2027-03-22 2 adults'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const trip = parseFlightQuery(query);
        if (options?.signal?.aborted) throw new Error('搜索已取消');
        const data = await fetchFlight(trip, ctx);
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: [{ ref: buildRef(trip), text: oneLine(data) }]
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: String(error?.message || error) }
        };
      }
    }
  }
};
