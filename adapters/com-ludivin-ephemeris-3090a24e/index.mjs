const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const INSTANT_RE = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?Z$/;
const COORD_RE = /^(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)$/;

function fail(message, code = 'OBJECT_INVALID_REF') {
  throw Object.assign(new Error(message), { code });
}

function isCalendarDate(value) {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function normalizeInstant(value) {
  if (DATE_RE.test(value)) {
    if (!isCalendarDate(value)) fail(`无效日期：${value}`);
    return `${value}T00:00:00Z`;
  }
  const match = INSTANT_RE.exec(value);
  if (!match) fail(`无效时刻：${value}，请使用 YYYY-MM-DD 或带 Z 的 UTC ISO 时刻`);
  const [, date, hour, minute, second] = match;
  if (!isCalendarDate(date) || Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59) {
    fail(`无效时刻：${value}`);
  }
  return value;
}

function parseCoordinates(value) {
  const match = COORD_RE.exec(value);
  if (!match) fail('坐标格式应为“纬度,经度”');
  const latitude = Number(match[1]);
  const longitude = Number(match[2]);
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    fail('纬度须在 -90 到 90 之间，经度须在 -180 到 180 之间');
  }
  return { latitude, longitude };
}

function parseAddress(address) {
  const match = /^([a-z_]+)=(.+)$/.exec(address);
  if (!match) fail('未知地址，应为 type=value 格式');
  try {
    return { type: match[1], value: decodeURIComponent(match[2]) };
  } catch {
    fail('地址编码无效');
  }
}

function buildRequest(type, value) {
  switch (type) {
    case 'sky':
      return { binding: 'eph_planet_positions', args: { datetime: normalizeInstant(value) } };
    case 'moon_phase':
      return { binding: 'eph_moon_phase', args: { datetime: normalizeInstant(value) } };
    case 'aspects':
      return { binding: 'eph_aspects', args: { datetime: normalizeInstant(value) } };
    case 'current_sky': {
      const { latitude, longitude } = parseCoordinates(value);
      return { binding: 'eph_current_sky', args: { latitude, longitude } };
    }
    default:
      fail(`未知对象类型：${type}`);
  }
}

function upstreamMessage(result) {
  const item = Array.isArray(result?.content)
    ? result.content.find((entry) => entry?.type === 'text' && typeof entry.text === 'string')
    : null;
  return item ? item.text.slice(0, 300) : '上游未返回可读错误信息';
}

async function callUpstream(ctx, binding, args) {
  const result = await ctx.mcp.call(binding, args);
  if (!result || result.isError) fail(`上游读取失败：${upstreamMessage(result)}`, 'UPSTREAM_ERROR');
  return result;
}

function parsePayload(result) {
  const structured = result.structuredContent;
  if (structured && typeof structured === 'object' && !Array.isArray(structured)) return structured;

  const content = Array.isArray(result.content) ? result.content : [];
  const text = content
    .filter((entry) => entry?.type === 'text' && typeof entry.text === 'string')
    .map((entry) => entry.text)
    .join('')
    .trim();
  if (!text) fail('上游未返回结构化数据', 'UPSTREAM_INVALID_RESPONSE');

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    fail('上游返回内容不是可解析的 JSON', 'UPSTREAM_INVALID_RESPONSE');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    fail('上游返回的数据不是对象', 'UPSTREAM_INVALID_RESPONSE');
  }
  return parsed;
}

export async function resolve(address, _options, ctx) {
  const { type, value } = parseAddress(address);
  const request = buildRequest(type, value);
  const result = await callUpstream(ctx, request.binding, request.args);
  return { type, data: parsePayload(result) };
}
