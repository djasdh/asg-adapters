const INSTANCE = 'got_a_plan_list_trips';
const LIST_KEYS = ['trips', 'items', 'results', 'data'];
const ID_KEYS = ['id', 'trip_id', 'tripId', 'uuid'];
const AUTH_RE = /401|403|unauthori[sz]ed|forbidden|auth|sign.?in|log.?in|token|登录|令牌|未授权/i;

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isTextPart(part) {
  if (!part) return false;
  if (part.type !== 'text') return false;
  return typeof part.text === 'string';
}

function textOf(result) {
  const parts = result && Array.isArray(result.content) ? result.content : [];
  return parts.filter(isTextPart).map((part) => part.text).join('\n').trim();
}

function upstreamFailure(result) {
  const text = textOf(result) || 'Got a Plan 读取失败';
  const code = AUTH_RE.test(text) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR';
  return fail(text, code);
}

function readStructured(result) {
  const value = result.structuredContent;
  if (value === null || typeof value !== 'object') return null;
  return value;
}

function readJsonText(result) {
  const text = textOf(result);
  if (!text) throw fail('上游未返回可解析内容', 'OBJECT_UPSTREAM_INVALID');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游文本内容不是 JSON', 'OBJECT_UPSTREAM_INVALID');
  }
}

function decode(result) {
  if (!result || typeof result !== 'object') {
    throw fail('上游返回为空', 'OBJECT_UPSTREAM_ERROR');
  }
  if (result.isError) throw upstreamFailure(result);
  const structured = readStructured(result);
  if (structured !== null) return structured;
  return readJsonText(result);
}

function collectItems(value, depth = 0) {
  if (Array.isArray(value)) return value;
  if (!isRecord(value)) return null;
  if (depth > 2) return null;
  return findList(value, depth);
}

function findList(value, depth) {
  for (const key of LIST_KEYS) {
    const found = collectItems(value[key], depth + 1);
    if (found) return found;
  }
  return null;
}

function tripId(trip) {
  if (!isRecord(trip)) return null;
  for (const key of ID_KEYS) {
    const value = trip[key];
    if (typeof value === 'string' && value.length > 0) return value;
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return null;
}

function parseAddress(address) {
  const match = /^trip=([^\s]+)$/.exec(address);
  if (!match) {
    throw fail('未知地址，应为 trip=<行程ID>', 'OBJECT_INVALID_REF');
  }
  return match[1];
}

async function loadTrips(ctx) {
  const result = await ctx.mcp.call(INSTANCE, {});
  const payload = decode(result);
  const trips = collectItems(payload);
  if (!trips) {
    throw fail('无法识别 list_trips 返回的行程列表', 'OBJECT_UPSTREAM_INVALID');
  }
  return trips;
}

export async function resolve(address, _options, ctx) {
  const id = parseAddress(address);
  const trips = await loadTrips(ctx);
  const trip = trips.find((item) => tripId(item) === id);
  if (!trip) throw fail(`未找到行程 ${id}`, 'OBJECT_NOT_FOUND');
  return { type: 'trip', data: trip };
}
