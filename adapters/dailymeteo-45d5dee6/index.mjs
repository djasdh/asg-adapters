const PREFIX = 'dailymeteo';
const COORDINATES = /^(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)$/;

function fail(message, code = 'OBJECT_INVALID_REF') {
  throw Object.assign(new Error(message), { code });
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function upstreamFailure(result, name) {
  const parts = asArray(result?.content)
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text.trim())
    .filter(Boolean);
  const reason = parts.join(' ').slice(0, 400) || `${name} 调用失败`;
  const auth = /api.?key|unauthori[sz]ed|forbidden|401|403|credits?/i.test(reason);
  throw Object.assign(new Error(reason), {
    code: auth ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM',
  });
}

function unwrap(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const keys = Object.keys(value);
  return keys.length === 1 && keys[0] === 'result' ? value.result : value;
}

function bodyOf(result, name) {
  if (result?.isError) upstreamFailure(result, name);
  let data = result?.structuredContent;
  if (data == null) {
    const text = asArray(result?.content)
      .filter((part) => part?.type === 'text' && typeof part.text === 'string')
      .map((part) => part.text.trim())
      .filter(Boolean)
      .join('\n')
      .trim();
    if (!text) fail(`${name} 未返回内容`, 'OBJECT_INVALID_RESPONSE');
    try {
      data = JSON.parse(text);
    } catch {
      data = { text };
    }
  }
  data = unwrap(data);
  if (data == null || typeof data !== 'object') {
    fail(`${name} 返回了无法识别的数据`, 'OBJECT_INVALID_RESPONSE');
  }
  return data;
}

async function callTool(ctx, name, args) {
  let result;
  try {
    result = await ctx.mcp.call(name, args);
  } catch (error) {
    const detail = error?.message ?? String(error);
    throw Object.assign(new Error(`调用 ${name} 失败: ${detail}`), {
      code: 'OBJECT_UPSTREAM',
    });
  }
  return bodyOf(result, name);
}

function coordsOf(row) {
  const rawLat = row?.latitude ?? row?.lat;
  const rawLon = row?.longitude ?? row?.lon ?? row?.lng;
  if (rawLat == null || rawLon == null || rawLat === '' || rawLon === '') return null;
  const latitude = Number(rawLat);
  const longitude = Number(rawLon);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return { latitude, longitude };
}

function pickPlace(data) {
  const rows = [
    data,
    data?.location,
    ...asArray(data?.results),
    ...asArray(data?.locations),
    ...asArray(data),
  ];
  const hit = rows.find((row) => row && typeof row === 'object' && coordsOf(row));
  if (!hit) fail('未找到对应地点', 'OBJECT_NOT_FOUND');
  const point = coordsOf(hit);
  return {
    ...hit,
    name: hit.name ?? hit.display_name ?? hit.label ?? '未命名地点',
    latitude: point.latitude,
    longitude: point.longitude,
  };
}

function decodePlace(value) {
  try {
    const place = decodeURIComponent(value).trim();
    if (!place) throw new Error('empty place');
    return place;
  } catch {
    fail('地点名称的 URL 编码无效');
  }
}

function coordinates(value) {
  const match = COORDINATES.exec(value);
  if (!match) fail('坐标格式应为 latitude,longitude');
  const latitude = Number(match[1]);
  const longitude = Number(match[2]);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) fail('坐标不是有效数字');
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) fail('坐标超出经纬度范围');
  return { latitude, longitude };
}

function linksAt(point) {
  const pair = `${point.latitude},${point.longitude}`;
  return {
    weather: {
      ref: `${PREFIX}@weather=${pair}`,
      text: '该坐标的历史天气统计',
    },
    climate: {
      ref: `${PREFIX}@climate=${pair}`,
      text: '该坐标的气候常年值及变化',
    },
  };
}

async function resolveLocation(encoded, ctx) {
  const place = decodePlace(encoded);
  const data = await callTool(ctx, 'find_location', { query: place });
  const record = pickPlace(data);
  return {
    type: 'location',
    data: record,
    links: linksAt(record),
  };
}

async function resolveWeather(point, ctx) {
  const data = await callTool(ctx, 'get_weather', point);
  return {
    type: 'weather',
    data,
    links: { climate: linksAt(point).climate },
  };
}

async function resolveClimate(point, ctx) {
  const data = await callTool(ctx, 'get_climate_normals', point);
  return {
    type: 'climate',
    data,
    links: { weather: linksAt(point).weather },
  };
}

export async function resolve(address, options, ctx) {
  const match = /^(location|weather|climate)=(.+)$/.exec(address);
  if (!match) fail('不支持的 DailyMeteo 地址');
  const type = match[1];
  const value = match[2];
  if (type === 'location') return resolveLocation(value, ctx);
  const point = coordinates(value);
  return type === 'weather'
    ? resolveWeather(point, ctx)
    : resolveClimate(point, ctx);
}
