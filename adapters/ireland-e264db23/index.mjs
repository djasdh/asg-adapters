const ADAPTER = 'ireland-e264db23';

const CELEX_RE = /^[0-9CE]\d{4}[A-Z]{1,2}\d{1,5}(?:\(\d{1,3}\))?(?:-\d{8})?$/;
const ELI_RE = /^https?:\/\/data\.europa\.eu\/eli\/[a-z_]{2,20}\/\d{4}\/\d{1,5}\/oj$/;

const IRELAND = {
  minLat: 51.2,
  maxLat: 55.6,
  minLon: -11,
  maxLon: -5.3
};

const fail = (code, message) => Object.assign(new Error(message), { code });
const invalid = (message = '未知地址') => fail('OBJECT_INVALID_REF', message);
const plain = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);

function textOf(result) {
  const content = result?.content;
  if (!Array.isArray(content)) return '';
  const part = content.find((item) => item && item.type === 'text' && typeof item.text === 'string');
  return part ? part.text : '';
}

function parsePayload(result) {
  if (plain(result?.structuredContent)) return result.structuredContent;
  const text = textOf(result);
  if (!text) throw fail('OBJECT_UPSTREAM', '上游未返回可解析内容');
  try {
    const value = JSON.parse(text);
    if (!plain(value)) throw new Error('not an object');
    return value;
  } catch {
    throw fail('OBJECT_UPSTREAM', '上游返回了无法解析的内容');
  }
}

function upstreamFromResult(result) {
  let body = {};
  try {
    body = JSON.parse(textOf(result) || '{}');
  } catch {
    body = {};
  }
  const source = plain(body?.error) ? body.error : (plain(body) ? body : {});
  const code = typeof source.code === 'string' && source.code ? source.code : 'OBJECT_UPSTREAM';
  const message = typeof source.message === 'string' && source.message ? source.message : '上游调用失败';
  return fail(code, message);
}

async function callTool(ctx, name, args) {
  let result;
  try {
    result = await ctx.mcp.call(name, args);
  } catch (error) {
    throw fail('OBJECT_UPSTREAM', error?.message || '上游调用失败');
  }
  if (result?.isError) throw upstreamFromResult(result);
  return parsePayload(result);
}

async function readObject(ctx, name, args) {
  try {
    return await callTool(ctx, name, args);
  } catch (error) {
    const code = error?.code;
    if (code === 'NOT_FOUND') throw fail('OBJECT_NOT_FOUND', error.message);
    if (code === 'BAD_ARGS') throw fail('OBJECT_INVALID_REF', error.message);
    if (code === 'AUTH_REQUIRED' || code === 'UNAUTHORIZED' || code === 'FORBIDDEN') {
      throw fail('OBJECT_AUTH_REQUIRED', error.message);
    }
    throw error;
  }
}

function envData(envelope, label) {
  const data = plain(envelope) ? envelope.data : null;
  if (!plain(data)) throw fail('OBJECT_UPSTREAM', `${label}响应缺少 data`);
  return data;
}

function inIreland(lat, lon) {
  return isNumber(lat) && isNumber(lon)
    && lat >= IRELAND.minLat && lat <= IRELAND.maxLat
    && lon >= IRELAND.minLon && lon <= IRELAND.maxLon;
}

function parsePoint(address, type) {
  const pattern = new RegExp(`^${type}=(-?\\d+(?:\\.\\d+)?),(-?\\d+(?:\\.\\d+)?)$`);
  const match = pattern.exec(address);
  if (!match) throw invalid();
  const lat = Number(match[1]);
  const lon = Number(match[2]);
  if (!inIreland(lat, lon)) throw invalid('坐标不在爱尔兰范围内');
  return { lat, lon };
}

function pointRef(type, lat, lon) {
  return `${ADAPTER}@${type}=${Number(lat)},${Number(lon)}`;
}

function parseLaw(address) {
  const celexMatch = /^law=celex:(.+)$/.exec(address);
  if (celexMatch) {
    if (!CELEX_RE.test(celexMatch[1])) throw invalid('CELEX 编号格式无效');
    return { celex: celexMatch[1] };
  }
  const eliMatch = /^law=eli:(.+)$/.exec(address);
  if (eliMatch) {
    if (!ELI_RE.test(eliMatch[1])) throw invalid('ELI 地址格式无效');
    return { eli: eliMatch[1] };
  }
  throw invalid();
}

async function resolveLaw(address, ctx) {
  const args = parseLaw(address);
  const envelope = await readObject(ctx, 'ireland_eu_law_lookup', args);
  const data = envData(envelope, '欧盟法律');
  if (!Array.isArray(data.documents) || data.documents.length === 0) {
    throw fail('OBJECT_NOT_FOUND', '未找到对应的欧盟法律文件');
  }
  return {
    type: 'law',
    data: {
      query: data.query ?? args,
      documents: data.documents,
      total: Number.isInteger(data.total) ? data.total : data.documents.length
    }
  };
}

async function resolveMap(address, ctx) {
  const { lat, lon } = parsePoint(address, 'map');
  const envelope = await readObject(ctx, 'ireland_boundaries_at_point', { lat, lon });
  const data = envData(envelope, '地图边界');
  return {
    type: 'map',
    data,
    links: {
      weather: {
        ref: pointRef('weather', lat, lon),
        text: '该坐标的天气预报与全国天气预警'
      }
    }
  };
}

function weatherFrom(data, lat, lon) {
  const forecast = data.forecast;
  if (!plain(forecast) || plain(forecast.error)) {
    throw fail('OBJECT_UPSTREAM', '天气预报读取失败');
  }
  return {
    place: data.place ?? null,
    county: data.county ?? null,
    lat: isNumber(data.lat) ? data.lat : lat,
    lon: isNumber(data.lon) ? data.lon : lon,
    nearest_met_station: data.nearest_met_station ?? null,
    forecast,
    national_warnings: Array.isArray(data.national_warnings) ? data.national_warnings : null
  };
}

async function resolveWeather(address, ctx) {
  const { lat, lon } = parsePoint(address, 'weather');
  const envelope = await readObject(ctx, 'ireland_snapshot', { lat, lon });
  const data = envData(envelope, '天气');
  const weather = weatherFrom(data, lat, lon);
  return {
    type: 'weather',
    data: weather,
    links: {
      map: {
        ref: pointRef('map', lat, lon),
        text: '该坐标的行政区划与边界'
      }
    }
  };
}

export async function resolve(address, { signal, version }, ctx) {
  if (typeof address !== 'string') throw invalid();
  if (address.startsWith('law=')) return resolveLaw(address, ctx);
  if (address.startsWith('map=')) return resolveMap(address, ctx);
  if (address.startsWith('weather=')) return resolveWeather(address, ctx);
  throw invalid();
}

function searchLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 10;
  return Math.min(20, Math.max(1, Math.trunc(number)));
}

async function findPlaces(ctx, name, limit) {
  try {
    return await callTool(ctx, 'ireland_locate_place', { name, limit });
  } catch (error) {
    if (error?.code === 'NOT_FOUND') return null;
    throw error;
  }
}

function validPlace(place) {
  return plain(place)
    && typeof place.name === 'string'
    && place.name.trim().length > 0
    && inIreland(place.lat, place.lon);
}

function placeText(place) {
  const names = place.irish ? `${place.name} / ${place.irish}` : place.name;
  const meta = [place.kind, place.county].filter(Boolean).join(', ');
  return `${names}${meta ? ` (${meta})` : ''}`.replace(/\s+/g, ' ').trim();
}

function searchResults(envelope) {
  const data = envData(envelope, '地名');
  const places = Array.isArray(data.places) ? data.places : [];
  return places.filter(validPlace).map((place) => ({
    ref: pointRef('map', place.lat, place.lon),
    text: placeText(place)
  }));
}

async function runSearch(query, options, ctx) {
  const name = typeof query === 'string' ? query.trim() : '';
  if (name.length < 2 || name.length > 80) {
    throw new Error('查询须为 2–80 个字符的爱尔兰地名');
  }
  const envelope = await findPlaces(ctx, name, searchLimit(options?.recallLimit));
  return envelope ? searchResults(envelope) : [];
}

export const engine = {
  id: 'gateway.search:ireland-e264db23',
  group: 'gateway.search',
  name: 'ireland-e264db23',
  displayName: '爱尔兰地名与地图',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Dingle', 'Galway', 'An Daingean']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const results = await runSearch(query, options, ctx);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || '搜索失败' }
        };
      }
    }
  }
};
