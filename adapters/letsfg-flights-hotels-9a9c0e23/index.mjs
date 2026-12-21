const ADAPTER_ID = 'letsfg-flights-hotels-9a9c0e23';

const SOURCE = Object.freeze({
  flightSearch: 'letsfg_search_flights',
  hotelCity: 'letsfg_resolve_hotel_city',
  hotelSearch: 'letsfg_search_hotels',
});

const FLIGHT_PREFIX = 'flight_search=';
const HOTEL_PREFIX = 'hotel_search=';

function fail(message, code = 'OBJECT_INVALID_REF') {
  const error = new Error(message);
  error.code = code;
  return error;
}

function errorMessage(error) {
  return error && error.message ? String(error.message) : String(error);
}

function readText(res) {
  if (!Array.isArray(res?.content)) return '';
  const block = res.content.find((item) => item?.type === 'text' && typeof item.text === 'string');
  return block ? block.text : '';
}

function errorText(res) {
  const text = readText(res);
  if (text) return text.replace(/\s+/g, ' ').slice(0, 500);
  const raw = res?.structuredContent;
  if (!raw || typeof raw !== 'object') return '上游读取失败';
  return String(raw.detail || raw.message || raw.error || '上游读取失败');
}

function decodePayload(res) {
  const raw = res.structuredContent != null
    ? res.structuredContent
    : JSON.parse(readText(res) || 'null');
  if (raw == null) throw new Error('上游返回空响应');
  if (typeof raw === 'object' && raw.error) {
    throw new Error(String(raw.detail || raw.message || raw.error));
  }
  return raw;
}

function readPayload(res) {
  if (!res) throw new Error('上游无响应');
  if (res.isError) throw new Error(errorText(res));
  return decodePayload(res);
}

function iataParam(value, name) {
  if (!/^[A-Za-z]{3}$/.test(value ?? '')) {
    throw fail(`${name} 需为三位 IATA 代码`, 'OBJECT_INVALID_REF');
  }
  return value.toUpperCase();
}

function dateParam(value, name) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? '')) {
    throw fail(`${name} 需为 YYYY-MM-DD`, 'OBJECT_INVALID_REF');
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw fail(`${name} 不是有效日期`, 'OBJECT_INVALID_REF');
  }
  return value;
}

function optionalDateParam(value, name) {
  if (!value) return null;
  return dateParam(value, name);
}

function intParam(value, name, fallback, min, max) {
  if (value == null || value === '') return fallback;
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw fail(`${name} 需为 ${min}-${max} 的整数`, 'OBJECT_INVALID_REF');
  }
  return number;
}

function currencyParam(value, fallback = 'EUR') {
  const code = String(value || fallback).toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) {
    throw fail('currency 需为三位 ISO 4217 代码', 'OBJECT_INVALID_REF');
  }
  return code;
}

function nationalityParam(value) {
  const code = String(value || 'PL').toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) {
    throw fail('nationality 需为两位国家代码', 'OBJECT_INVALID_REF');
  }
  return code;
}

function cabinParam(value) {
  if (!value) return null;
  const cabin = String(value).toUpperCase();
  if (!/^[MWCF]$/.test(cabin)) {
    throw fail('cabin 仅支持 M、W、C、F', 'OBJECT_INVALID_REF');
  }
  return cabin;
}

function parseChildAges(value) {
  if (!value) return [];
  const ages = String(value).split(',').map((part) => part.trim()).filter(Boolean).map(Number);
  if (ages.some((age) => !Number.isInteger(age) || age < 0 || age > 17)) {
    throw fail('child_ages 需为 0-17 的逗号分隔整数', 'OBJECT_INVALID_REF');
  }
  return ages;
}

function parseFlightAddress(address) {
  const params = new URLSearchParams(address.slice(FLIGHT_PREFIX.length));
  const offerId = params.get('id');
  if (offerId && offerId.length > 512) {
    throw fail('报价 ID 过长', 'OBJECT_INVALID_REF');
  }
  return {
    origin: iataParam(params.get('o'), 'o'),
    destination: iataParam(params.get('d'), 'd'),
    date_from: dateParam(params.get('date'), 'date'),
    return_from: optionalDateParam(params.get('ret'), 'ret'),
    adults: intParam(params.get('adults'), 'adults', 1, 1, 9),
    children: intParam(params.get('children'), 'children', 0, 0, 8),
    currency: currencyParam(params.get('currency')),
    cabin_class: cabinParam(params.get('cabin')),
    offerId: offerId || null,
  };
}

function parseHotelAddress(address) {
  const params = new URLSearchParams(address.slice(HOTEL_PREFIX.length));
  const city = String(params.get('city') || '').trim();
  if (!city) throw fail('缺少城市名 city', 'OBJECT_INVALID_REF');
  const checkin = dateParam(params.get('checkin'), 'checkin');
  const checkout = dateParam(params.get('checkout'), 'checkout');
  if (checkout <= checkin) throw fail('checkout 必须晚于 checkin', 'OBJECT_INVALID_REF');
  return {
    city,
    check_in: checkin,
    check_out: checkout,
    adults: intParam(params.get('adults'), 'adults', 2, 1, 8),
    children: intParam(params.get('children'), 'children', 0, 0, 8),
    child_ages: parseChildAges(params.get('child_ages')),
    nationality: nationalityParam(params.get('nationality')),
    currency: currencyParam(params.get('currency'), 'USD'),
    limit: intParam(params.get('limit'), 'limit', 40, 1, 100),
  };
}

function flightSearchArgs(query, maxResults) {
  const args = {
    origin: query.origin,
    destination: query.destination,
    date_from: query.date_from,
    adults: query.adults ?? 1,
    children: query.children ?? 0,
    currency: query.currency ?? 'EUR',
    max_results: maxResults,
  };
  if (query.return_from) args.return_from = query.return_from;
  if (query.cabin_class) args.cabin_class = query.cabin_class;
  return args;
}

function extractOffers(data) {
  if (data && data.error) throw new Error(String(data.detail || data.message || data.error));
  if (!data || typeof data !== 'object') throw new Error('上游响应不是对象');
  if (!Array.isArray(data.offers)) throw new Error('上游响应缺少 offers 数组');
  return data.offers.filter((offer) => offer && typeof offer === 'object');
}

function buildFlightData(query, offers, data) {
  const result = {
    query: {
      origin: query.origin,
      destination: query.destination,
      date_from: query.date_from,
      return_from: query.return_from ?? null,
      adults: query.adults ?? 1,
      children: query.children ?? 0,
      currency: query.currency ?? 'EUR',
      cabin_class: query.cabin_class ?? null,
    },
    search_id: data.search_id ?? null,
    origin: data.origin ?? query.origin,
    destination: data.destination ?? query.destination,
    currency: data.currency ?? query.currency ?? 'EUR',
    total_results: data.total_results ?? offers.length,
    pricing_note: data.pricing_note ?? null,
    search_params: data.search_params ?? null,
    offers,
  };
  if (query.offerId) result.selected_offer_id = query.offerId;
  return result;
}

async function searchFlights(query, maxResults, ctx) {
  const res = await ctx.mcp.call(SOURCE.flightSearch, flightSearchArgs(query, maxResults));
  return readPayload(res);
}

async function resolveFlight(address, ctx) {
  const query = parseFlightAddress(address);
  const data = await searchFlights(query, 50, ctx);
  const offers = extractOffers(data);
  if (!query.offerId) {
    return { type: 'flight_search', data: buildFlightData(query, offers, data) };
  }
  const offer = offers.find((item) => String(item.id) === query.offerId);
  if (!offer) throw fail('当前搜索结果中不存在该报价，可能已过期', 'OBJECT_NOT_FOUND');
  const payload = buildFlightData(query, [offer], data);
  payload.offer = offer;
  return { type: 'flight_search', data: payload };
}

function cityNameOf(row) {
  return String(row?.Name ?? row?.name ?? '');
}

function cityIdOf(row) {
  return String(row?.Id ?? row?.id ?? '');
}

function normalizeText(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '');
}

function cityRows(data) {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.results)) return data.results;
  throw new Error('上游城市解析响应异常');
}

function pickCity(rows, query) {
  if (!rows.length) throw fail('未找到该城市', 'OBJECT_NOT_FOUND');
  const target = normalizeText(query);
  const exact = rows.filter((row) => normalizeText(cityNameOf(row)) === target);
  if (exact.length === 1) return exact[0];
  if (rows.length === 1) return rows[0];
  throw fail('城市名匹配不唯一，请使用更完整的城市名', 'OBJECT_INVALID_REF');
}

async function resolveHotelCity(city, ctx) {
  const res = await ctx.mcp.call(SOURCE.hotelCity, { query: city });
  return pickCity(cityRows(readPayload(res)), city);
}

function hotelSearchArgs(query, city) {
  const id = cityIdOf(city);
  const numericId = Number(id);
  const args = {
    city_id: id !== '' && Number.isFinite(numericId) ? numericId : id,
    city_name: cityNameOf(city) || query.city,
    check_in: query.check_in,
    check_out: query.check_out,
    adults: query.adults,
    children: query.children,
    nationality: query.nationality,
    limit: query.limit,
    with_images: true,
    currency: query.currency,
  };
  if (query.child_ages.length) args.child_ages = query.child_ages;
  return args;
}

function buildHotelData(query, city, data) {
  return {
    query: {
      city: query.city,
      check_in: query.check_in,
      check_out: query.check_out,
      adults: query.adults,
      children: query.children,
      child_ages: query.child_ages,
      nationality: query.nationality,
      currency: query.currency,
      limit: query.limit,
    },
    city: { id: cityIdOf(city), name: cityNameOf(city) },
    session_id: data.session_id ?? null,
    currency: data.currency ?? query.currency,
    supplier_currency: data.supplier_currency ?? null,
    markup_rate: data.markup_rate ?? null,
    fx_rate: data.fx_rate ?? null,
    fx_as_of: data.fx_as_of ?? null,
    count: data.count ?? data.hotels.length,
    hotels: data.hotels,
    terms: data.terms ?? null,
    caveats: data.caveats ?? null,
  };
}

async function searchHotels(query, ctx) {
  const city = await resolveHotelCity(query.city, ctx);
  const res = await ctx.mcp.call(SOURCE.hotelSearch, hotelSearchArgs(query, city));
  const data = readPayload(res);
  if (!Array.isArray(data.hotels)) throw new Error('上游酒店搜索响应缺少 hotels 数组');
  return { city, data };
}

async function resolveHotel(address, ctx) {
  const query = parseHotelAddress(address);
  const { city, data } = await searchHotels(query, ctx);
  return { type: 'hotel_search', data: buildHotelData(query, city, data) };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw fail('未知地址');
  if (address.startsWith(FLIGHT_PREFIX)) return resolveFlight(address, ctx);
  if (address.startsWith(HOTEL_PREFIX)) return resolveHotel(address, ctx);
  throw fail('未知地址');
}

function priceText(offer) {
  if (offer.price_formatted) return String(offer.price_formatted);
  if (offer.price != null) return `${offer.price} ${offer.currency ?? ''}`.trim();
  return '';
}

function airlineText(offer) {
  if (!Array.isArray(offer.airlines) || !offer.airlines.length) return '';
  return offer.airlines.join('/');
}

function routeText(route) {
  const segments = Array.isArray(route?.segments) ? route.segments : [];
  if (!segments.length) return '';
  const first = segments[0];
  const last = segments[segments.length - 1];
  const stops = route.stopovers != null ? ` ${route.stopovers} stop(s)` : '';
  return `${first.origin ?? '?'}->${last.destination ?? '?'}${stops}`;
}

function departureText(route) {
  const first = Array.isArray(route?.segments) ? route.segments[0] : null;
  if (!first?.departure) return '';
  return `depart ${first.departure}`;
}

function summarizeOffer(offer) {
  const parts = [
    priceText(offer),
    airlineText(offer),
    routeText(offer.outbound),
    departureText(offer.outbound),
  ];
  return parts.filter(Boolean).join(' | ').replace(/\s+/g, ' ').trim();
}

function buildFlightRef(query, offerId) {
  const params = new URLSearchParams({
    o: query.origin,
    d: query.destination,
    date: query.date_from,
    id: String(offerId),
  });
  if (query.return_from) params.set('ret', query.return_from);
  return `${ADAPTER_ID}@${FLIGHT_PREFIX}${params.toString()}`;
}

function parseEngineQuery(query) {
  const tokens = String(query ?? '').trim().split(/\s+/).filter(Boolean);
  if (tokens[0] && /^(flight|航班|机票)$/i.test(tokens[0])) tokens.shift();
  if (tokens.length !== 3 && tokens.length !== 4) {
    throw fail('查询格式应为 GDN BER 2027-03-03 [返程日期]', 'OBJECT_INVALID_REF');
  }
  return {
    origin: iataParam(tokens[0], '出发地'),
    destination: iataParam(tokens[1], '目的地'),
    date_from: dateParam(tokens[2], '出发日期'),
    return_from: optionalDateParam(tokens[3], '返程日期'),
  };
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'LetsFG 航班搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['GDN BER 2027-03-03', 'LON BCN 2027-04-01 2027-04-05'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const parsed = parseEngineQuery(query);
        const limit = Math.min(50, Math.max(1, Number(options?.recallLimit) || 10));
        const data = await searchFlights(parsed, limit, ctx);
        const offers = extractOffers(data)
          .filter((offer) => offer.id != null)
          .slice(0, limit);
        const results = offers.map((offer) => ({
          ref: buildFlightRef(parsed, offer.id),
          text: summarizeOffer(offer),
        }));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: errorMessage(error) },
        };
      }
    },
  },
};
