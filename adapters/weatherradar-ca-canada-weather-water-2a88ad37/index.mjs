const TOOL = {
  forecast: 'get_canada_weather_forecast',
  alerts: 'get_canada_weather_alerts',
  stormLog: 'get_canada_historical_storm_log',
};

const LOCATION_KEYS = new Set(['city', 'postal_code', 'lat', 'lon', 'date']);

function invalid(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function assertKeys(params, allowed) {
  for (const key of params.keys()) {
    if (!allowed.has(key)) throw invalid(`不支持的参数：${key}`);
  }
}

function readOne(params, key) {
  const values = params.getAll(key);
  if (values.length > 1) throw invalid(`参数重复：${key}`);
  return values.length === 1 ? values[0] : null;
}

function coordinateArgs(latText, lonText) {
  if (latText === null || lonText === null) throw invalid('坐标需同时提供 lat 和 lon');
  const lat = Number(latText);
  const lon = Number(lonText);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw invalid('坐标必须是数字');
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) throw invalid('坐标超出范围');
  return { lat, lon };
}

function readLocation(params) {
  assertKeys(params, LOCATION_KEYS);
  const city = readOne(params, 'city');
  const postal = readOne(params, 'postal_code');
  const latText = readOne(params, 'lat');
  const lonText = readOne(params, 'lon');
  const hasCoord = latText !== null || lonText !== null;
  if (hasCoord) {
    if (city !== null || postal !== null) throw invalid('位置参数不能混用');
    return coordinateArgs(latText, lonText);
  }
  if ((city === null) === (postal === null)) throw invalid('需且仅需提供 city 或 postal_code');
  const value = city ?? postal;
  if (!value.trim()) throw invalid('位置不能为空');
  return city !== null ? { city: value } : { postal_code: value };
}

function isValidDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function locationArgs(raw, withDate) {
  const params = new URLSearchParams(raw);
  const args = readLocation(params);
  if (!withDate) {
    if (params.has('date')) throw invalid('该对象不接受 date 参数');
    return args;
  }
  const date = readOne(params, 'date');
  if (date === null || !isValidDate(date)) throw invalid('日期格式应为 YYYY-MM-DD');
  return { ...args, date };
}

function upstreamError(response) {
  const detail = response?.content?.find?.((item) => item?.type === 'text')?.text;
  const message = detail ? `上游读取失败：${String(detail).slice(0, 300)}` : '上游读取失败';
  return Object.assign(new Error(message), { code: 'OBJECT_UPSTREAM_ERROR' });
}

function extractData(response) {
  if (response.structuredContent !== undefined && response.structuredContent !== null) {
    return response.structuredContent;
  }
  const text = response.content?.find?.((item) => item?.type === 'text')?.text;
  if (typeof text !== 'string' || !text.trim()) throw new Error('上游响应缺少可解析内容');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游响应不是有效 JSON');
  }
}

async function callTool(ctx, tool, args) {
  const response = await ctx.mcp.call(tool, args);
  if (!response || response.isError) throw upstreamError(response);
  const data = extractData(response);
  if (data === null || typeof data !== 'object') throw new Error('上游返回不是对象');
  return data;
}

async function fetchObject(ctx, type, tool, args) {
  const data = await callTool(ctx, tool, args);
  return { type, data };
}

export async function resolve(address, _options, ctx) {
  const match = /^(weather|alert|bill|log)=(.+)$/.exec(address);
  if (!match) throw invalid('未知对象地址');
  const type = match[1];
  const raw = match[2];
  if (type === 'weather') {
    return fetchObject(ctx, type, TOOL.forecast, locationArgs(raw, false));
  }
  if (type === 'alert') {
    const args = raw === 'ALL' ? { city: 'ALL' } : locationArgs(raw, false);
    return fetchObject(ctx, type, TOOL.alerts, args);
  }
  return fetchObject(ctx, type, TOOL.stormLog, locationArgs(raw, true));
}
