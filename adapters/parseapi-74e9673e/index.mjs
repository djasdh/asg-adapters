const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const WEATHER_RE = /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/;
const CONTROL_RE = /[\u0000-\u001f\u007f]/;
const LIST_KEYS = ['results', 'places', 'items', 'addresses', 'candidates', 'matches'];

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function splitAddress(address, prefix) {
  if (typeof address !== 'string' || !address.startsWith(prefix)) {
    throw fail('未知地址', 'OBJECT_INVALID_REF');
  }
  return address.slice(prefix.length);
}

function decodePart(text, label) {
  try {
    return decodeURIComponent(text);
  } catch {
    throw fail(`${label} 编码无效`, 'OBJECT_INVALID_REF');
  }
}

function textFrom(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const part = content.find(item => item?.type === 'text' && typeof item.text === 'string');
  return typeof part?.text === 'string' ? part.text : '';
}

function parseContent(result) {
  if (result?.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = textFrom(result);
  if (!text.trim()) throw fail('上游未返回数据', 'OBJECT_EMPTY');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游返回了无法解析的数据', 'OBJECT_INVALID_RESPONSE');
  }
}

function classify(message) {
  const lower = String(message ?? '').toLowerCase();
  if (/unauthor|forbidden|api.?key|auth|401|403|sign.?in|credential/.test(lower)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/not.?found|no result|404|无结果/.test(lower)) return 'OBJECT_NOT_FOUND';
  return undefined;
}

async function callTool(ctx, name, args) {
  let result;
  try {
    result = await ctx.mcp.call(name, args);
  } catch (error) {
    const message = String(error?.message ?? '上游调用失败');
    throw fail(message, classify(message));
  }
  if (result?.isError) {
    const message = textFrom(result) || '上游工具返回错误';
    throw fail(message, classify(message));
  }
  return parseContent(result);
}

function firstArray(value) {
  for (const key of LIST_KEYS) {
    if (Array.isArray(value[key])) return value[key];
  }
  return undefined;
}

function listPlace(value) {
  if (Array.isArray(value)) return value[0] ?? null;
  if (!isRecord(value)) return null;
  const direct = firstArray(value);
  if (direct !== undefined) return direct[0] ?? null;
  if (isRecord(value.data)) return listPlace(value.data);
  if (Array.isArray(value.data)) return value.data[0] ?? null;
  return value;
}

function validatePlaceQuery(query) {
  if (!query) throw fail('地点查询不能为空', 'OBJECT_INVALID_REF');
  if (query.length > 300) throw fail('地点查询过长', 'OBJECT_INVALID_REF');
  if (CONTROL_RE.test(query)) throw fail('地点查询包含控制字符', 'OBJECT_INVALID_REF');
  return query;
}

function parseCoordinate(text) {
  const value = Number(text);
  if (!Number.isFinite(value)) throw fail('经纬度无效', 'OBJECT_INVALID_REF');
  return value;
}

function inRange(value, min, max) {
  return value >= min && value <= max;
}

function parseCoordinates(raw) {
  const match = WEATHER_RE.exec(raw);
  if (!match) throw fail('天气地址应为 weather=<纬度>,<经度>', 'OBJECT_INVALID_REF');
  const lat = parseCoordinate(match[1]);
  const lon = parseCoordinate(match[2]);
  if (!inRange(lat, -90, 90) || !inRange(lon, -180, 180)) {
    throw fail('经纬度超出范围', 'OBJECT_INVALID_REF');
  }
  return {lat, lon};
}

async function resolveEmail(address, ctx) {
  const email = decodePart(splitAddress(address, 'email='), '邮箱').trim();
  if (!EMAIL_RE.test(email) || email.length > 254) {
    throw fail('邮箱地址格式无效', 'OBJECT_INVALID_REF');
  }
  const data = await callTool(ctx, 'parseapi_email', {email});
  return {type: 'email', data};
}

async function resolvePlace(address, ctx) {
  const query = validatePlaceQuery(decodePart(splitAddress(address, 'place='), '地点').trim());
  const data = await callTool(ctx, 'parseapi_place', {query});
  const place = listPlace(data);
  if (place === null) throw fail('未找到匹配地点', 'OBJECT_NOT_FOUND');
  return {type: 'place', data: place};
}

async function resolveWeather(address, ctx) {
  const raw = decodePart(splitAddress(address, 'weather='), '坐标').trim();
  const {lat, lon} = parseCoordinates(raw);
  const data = await callTool(ctx, 'parseapi_weather', {lat, lon});
  return {type: 'weather', data};
}

export async function resolve(address, {signal, version}, ctx) {
  if (typeof address !== 'string') throw fail('未知地址', 'OBJECT_INVALID_REF');
  if (address.startsWith('email=')) return resolveEmail(address, ctx);
  if (address.startsWith('place=')) return resolvePlace(address, ctx);
  if (address.startsWith('weather=')) return resolveWeather(address, ctx);
  throw fail('未知地址', 'OBJECT_INVALID_REF');
}
