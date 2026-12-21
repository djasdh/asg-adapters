const HISTORY_START = '2008-07-01';
const MAX_HISTORY_DAYS = 30;

function objectError(code, message) {
  return Object.assign(new Error(message), { code });
}

function invalidRef() {
  return objectError('OBJECT_INVALID_REF', '地址格式无效');
}

function badResponse(message = '上游返回了无法识别的数据') {
  return objectError('OBJECT_BAD_RESPONSE', message);
}

function textContent(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const part = content.find((item) => item?.type === 'text' && typeof item.text === 'string');
  return part ? part.text : '';
}

function classifyUpstreamError(message) {
  const text = String(message || '').toLowerCase();
  if (/\b(?:401|403|429)\b|unauthori[sz]ed|forbidden|api[\s_-]?key|invalid key|quota|subscription/.test(text)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/not found|unable to find|could not find|no (?:matching )?location|invalid location/.test(text)) {
    return 'OBJECT_NOT_FOUND';
  }
  return 'OBJECT_UPSTREAM_ERROR';
}

function upstreamResultError(result) {
  const message = textContent(result) || '上游工具返回错误';
  return objectError(classifyUpstreamError(message), message);
}

function parsePayload(result) {
  if (result?.structuredContent && !Array.isArray(result.structuredContent) && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = textContent(result);
  if (!text) throw badResponse('上游未返回内容');
  try {
    return JSON.parse(text);
  } catch {
    throw badResponse('上游文本内容不是有效 JSON');
  }
}

async function callUpstream(tool, args, ctx) {
  if (typeof ctx?.mcp?.call !== 'function') {
    throw objectError('OBJECT_UPSTREAM_ERROR', 'MCP 调用能力不可用');
  }
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    throw objectError('OBJECT_UPSTREAM_ERROR', `上游调用失败：${detail}`);
  }
  if (result?.isError) throw upstreamResultError(result);
  return parsePayload(result);
}

function requireData(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw badResponse('上游响应不是 JSON 对象');
  }
  const { data } = payload;
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw badResponse('上游响应缺少 data 对象');
  }
  return data;
}

function requireForecast(data) {
  if (!Array.isArray(data.weather) || data.weather.length === 0) {
    throw badResponse('上游未返回天气预报数据');
  }
}

function pickWeather(payload) {
  const data = requireData(payload);
  if (!Array.isArray(data.current_condition) || data.current_condition.length === 0) {
    throw badResponse('上游未返回当前天气数据');
  }
  requireForecast(data);
  return data;
}

function pickForecast(payload) {
  const data = requireData(payload);
  requireForecast(data);
  return data;
}

function decodeLocation(value) {
  let location;
  try {
    location = decodeURIComponent(value).trim();
  } catch {
    throw invalidRef();
  }
  if (!location) throw invalidRef();
  return location;
}

function assertIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw invalidRef();
  }
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw invalidRef();
  }
}

function rangeDays(start, end) {
  const startMs = Date.parse(`${start}T00:00:00Z`);
  const endMs = Date.parse(`${end}T00:00:00Z`);
  return Math.round((endMs - startMs) / 86400000);
}

function assertDateRange(start, end) {
  assertIsoDate(start);
  if (start < HISTORY_START) throw invalidRef();
  if (end === undefined) return;
  assertIsoDate(end);
  if (end < start) throw invalidRef();
  if (rangeDays(start, end) > MAX_HISTORY_DAYS) throw invalidRef();
}

function parseHistorical(rest) {
  const parts = rest.split(';');
  if (parts.length < 2 || parts.length > 3) throw invalidRef();
  const location = decodeLocation(parts[0]);
  const startDate = parts[1];
  const endDate = parts[2];
  assertDateRange(startDate, endDate);
  return { type: 'historical', location, startDate, endDate };
}

function parseInput(address) {
  const match = /^(weather|marine|ski|historical)=(.+)$/.exec(address);
  if (!match) throw invalidRef();
  const type = match[1];
  const rest = match[2];
  if (type === 'historical') return parseHistorical(rest);
  return { type, location: decodeLocation(rest) };
}

async function handleWeather(ctx, input) {
  const payload = await callUpstream('wwo_get_weather', {
    location: input.location,
    days: 3,
    interval: '3',
    include_air_quality: false,
    include_alerts: false
  }, ctx);
  return pickWeather(payload);
}

async function handleHistorical(ctx, input) {
  const payload = await callUpstream('wwo_get_historical_weather', {
    location: input.location,
    start_date: input.startDate,
    end_date: input.endDate,
    interval: '24'
  }, ctx);
  return pickForecast(payload);
}

async function handleMarine(ctx, input) {
  const payload = await callUpstream('wwo_get_marine_weather', {
    location: input.location,
    include_tides: true,
    interval: '3'
  }, ctx);
  return pickForecast(payload);
}

async function handleSki(ctx, input) {
  const payload = await callUpstream('wwo_get_ski_weather', {
    location: input.location,
    interval: '3'
  }, ctx);
  return pickForecast(payload);
}

const HANDLERS = {
  weather: handleWeather,
  historical: handleHistorical,
  marine: handleMarine,
  ski: handleSki
};

function invoke(input, ctx) {
  const handler = HANDLERS[input.type];
  if (!handler) throw invalidRef();
  return handler(ctx, input);
}

export async function resolve(address, options, ctx) {
  const input = parseInput(String(address ?? ''));
  const data = await invoke(input, ctx);
  return { type: input.type, data };
}
