const ADAPTER_ID = 'weather-geo-intel-6e00d599';

const SOURCES = {
  forecast: 'wgi_6e00d599_weather_forecast',
  alerts: 'wgi_6e00d599_weather_alerts',
  earthquakes: 'wgi_6e00d599_earthquakes'
};

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function textParts(result) {
  const content = result?.content;
  if (!Array.isArray(content)) return [];
  const parts = [];
  for (const part of content) {
    if (part?.type === 'text' && typeof part.text === 'string') {
      parts.push(part.text);
    }
  }
  return parts;
}

function upstreamMessage(result) {
  const parts = textParts(result);
  if (parts.length === 0) return '上游未提供错误文本';
  return parts.join(' ').slice(0, 300);
}

function decodePayload(result, tool) {
  if (result?.structuredContent != null) return result.structuredContent;
  const parts = textParts(result);
  if (parts.length === 0) {
    throw fail('UPSTREAM_BAD_RESPONSE', `${tool} 未返回可解析内容`);
  }
  const text = parts.join('\n').trim();
  if (!text) {
    throw fail('UPSTREAM_BAD_RESPONSE', `${tool} 返回了空文本`);
  }
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function callTool(ctx, source, args) {
  const result = await ctx.mcp.call(source, args);
  if (result?.isError) {
    throw fail('UPSTREAM_ERROR', `上游 ${source} 调用失败：${upstreamMessage(result)}`);
  }
  const payload = decodePayload(result, source);
  if (payload == null) {
    throw fail('UPSTREAM_BAD_RESPONSE', `上游 ${source} 返回了空数据`);
  }
  return payload;
}

function inRange(value, min, max) {
  return Number.isFinite(value) && value >= min && value <= max;
}

function parseCoords(value) {
  const match = /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(value);
  if (!match) {
    throw fail('OBJECT_INVALID_REF', '天气地址格式应为 weather=纬度,经度');
  }
  const lat = Number(match[1]);
  const lon = Number(match[2]);
  const valid = inRange(lat, -90, 90) && inRange(lon, -180, 180);
  if (!valid) {
    throw fail('OBJECT_INVALID_REF', '天气地址的纬度或经度超出有效范围');
  }
  return { lat, lon };
}

function parseState(value) {
  if (!/^[A-Za-z]{2}$/.test(value)) {
    throw fail('OBJECT_INVALID_REF', '预警地址格式应为 alert=两位州代码');
  }
  return value.toUpperCase();
}

async function resolveWeather(value, ctx) {
  const location = parseCoords(value);
  const forecast = await callTool(ctx, SOURCES.forecast, {
    lat: location.lat,
    lon: location.lon
  });
  return { type: 'weather', data: { location, forecast } };
}

async function resolveAlert(value, ctx) {
  const state = parseState(value);
  const alerts = await callTool(ctx, SOURCES.alerts, { state });
  return { type: 'alert', data: { state, alerts } };
}

async function resolveEarthquake(value, ctx) {
  if (value !== 'recent') {
    throw fail('OBJECT_INVALID_REF', '地震地址目前仅支持 earthquake=recent');
  }
  const result = await callTool(ctx, SOURCES.earthquakes, {});
  return { type: 'earthquake', data: { scope: 'recent', result } };
}

export async function resolve(address, _options, ctx) {
  const match = /^([a-z]+)=(.+)$/.exec(address);
  if (!match) {
    throw fail('OBJECT_INVALID_REF', `无法识别的 ${ADAPTER_ID} 地址`);
  }
  const kind = match[1];
  const value = match[2];
  if (kind === 'weather') return resolveWeather(value, ctx);
  if (kind === 'alert') return resolveAlert(value, ctx);
  if (kind === 'earthquake') return resolveEarthquake(value, ctx);
  throw fail('OBJECT_INVALID_REF', `未知对象类型：${kind}`);
}
