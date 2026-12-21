const ALERT_KEYS = ['alerts', 'weatherAlerts', 'events', 'data', 'results', 'items'];
const QUAKE_KEYS = ['earthquakes', 'quakes', 'data', 'results', 'items'];
const EVENT_KEYS = ['declarations', 'events', 'disasters', 'data', 'results', 'items'];
const TOTAL_KEYS = ['totalResults', 'totalCount', 'total', 'count'];

function fail(message, code) {
  throw Object.assign(new Error(message), { code });
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    fail('地址编码无效', 'OBJECT_INVALID_REF');
  }
}

function parseRef(address) {
  if (typeof address !== 'string') fail('地址必须为字符串', 'OBJECT_INVALID_REF');
  const separator = address.indexOf('=');
  if (separator <= 0) fail('地址格式应为 <type>=<参数>', 'OBJECT_INVALID_REF');
  const type = address.slice(0, separator);
  const rest = address.slice(separator + 1);
  const queryAt = rest.indexOf('?');
  const rawPath = queryAt >= 0 ? rest.slice(0, queryAt) : rest;
  const rawQuery = queryAt >= 0 ? rest.slice(queryAt + 1) : '';
  return { type, path: safeDecode(rawPath), query: new URLSearchParams(rawQuery) };
}

function readLimit(query, fallback) {
  const raw = query.get('limit');
  if (raw == null) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 100) {
    fail('limit 应为 1-100 的整数', 'OBJECT_INVALID_REF');
  }
  return value;
}

function readStates(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    fail(`${label} 不能为空`, 'OBJECT_INVALID_REF');
  }
  const normalized = value.trim().toUpperCase();
  if (normalized === 'ALL') return undefined;
  if (!/^[A-Z]{2}(,[A-Z]{2})*$/.test(normalized)) {
    fail(`${label} 应为逗号分隔的两位州代码`, 'OBJECT_INVALID_REF');
  }
  return normalized;
}

function readOptionalText(raw, label) {
  if (raw == null) return undefined;
  const value = raw.trim();
  if (!value || value.length > 100) fail(`${label} 参数无效`, 'OBJECT_INVALID_REF');
  return value;
}

function setIfDefined(args, key, value) {
  if (value !== undefined) args[key] = value;
}

function assignNumber(args, key, raw) {
  if (raw == null) return;
  const value = Number(raw);
  if (raw.trim() === '' || !Number.isFinite(value)) {
    fail(`${key} 必须是数字`, 'OBJECT_INVALID_REF');
  }
  args[key] = value;
}

function assignDate(args, key, raw) {
  if (raw == null) return;
  const value = raw.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    fail(`${key} 应为 YYYY-MM-DD`, 'OBJECT_INVALID_REF');
  }
  args[key] = value;
}

function assertLatest(path) {
  if (path.toLowerCase() !== 'latest') {
    fail('earthquake 地址应使用 latest', 'OBJECT_INVALID_REF');
  }
}

function assertMagnitudeRange(args) {
  const min = args.minMagnitude;
  const max = args.maxMagnitude;
  if (min !== undefined && max !== undefined && min > max) {
    fail('minMagnitude 不能大于 maxMagnitude', 'OBJECT_INVALID_REF');
  }
}

function parseYears(path) {
  if (path.toLowerCase() === 'all') return {};
  const match = /^(\d{4})(?:-(\d{4}))?$/.exec(path);
  if (!match) {
    fail('event 地址年份应为 YYYY 或 YYYY-YYYY 或 all', 'OBJECT_INVALID_REF');
  }
  const from = Number(match[1]);
  const to = match[2] ? Number(match[2]) : from;
  if (from > to) fail('年份范围无效', 'OBJECT_INVALID_REF');
  return { yearFrom: from, yearTo: to };
}

function buildAlertArgs(parts) {
  const args = { limit: readLimit(parts.query, 20) };
  setIfDefined(args, 'states', readStates(parts.path, 'alert 地址州代码'));
  setIfDefined(args, 'severity', readOptionalText(parts.query.get('severity'), 'severity'));
  setIfDefined(args, 'urgency', readOptionalText(parts.query.get('urgency'), 'urgency'));
  setIfDefined(args, 'eventTypes', readOptionalText(parts.query.get('event'), 'event'));
  return args;
}

function buildEarthquakeArgs(parts) {
  assertLatest(parts.path);
  const args = { limit: readLimit(parts.query, 20) };
  assignNumber(args, 'minMagnitude', parts.query.get('minMagnitude'));
  assignNumber(args, 'maxMagnitude', parts.query.get('maxMagnitude'));
  assignDate(args, 'startDate', parts.query.get('startDate'));
  assignDate(args, 'endDate', parts.query.get('endDate'));
  setIfDefined(args, 'alertLevel', readOptionalText(parts.query.get('alertLevel'), 'alertLevel'));
  assertMagnitudeRange(args);
  return args;
}

function buildEventArgs(parts) {
  const args = { ...parseYears(parts.path), limit: readLimit(parts.query, 20) };
  const statesRaw = parts.query.get('states');
  if (statesRaw != null) setIfDefined(args, 'states', readStates(statesRaw, 'states'));
  setIfDefined(args, 'incidentTypes', readOptionalText(parts.query.get('incidentTypes'), 'incidentTypes'));
  return args;
}

function findTextPart(content) {
  if (!Array.isArray(content)) return null;
  for (const part of content) {
    if (isRecord(part) && part.type === 'text' && typeof part.text === 'string') return part;
  }
  return null;
}

function findArray(value, keys) {
  if (Array.isArray(value)) return value;
  if (!isRecord(value)) return null;
  for (const key of keys) {
    if (Array.isArray(value[key])) return value[key];
  }
  return null;
}

function findNumber(value, keys) {
  if (!isRecord(value)) return null;
  for (const key of keys) {
    const candidate = value[key];
    if (typeof candidate === 'number' && Number.isFinite(candidate)) return candidate;
  }
  return null;
}

function parsePayload(result) {
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const textPart = findTextPart(result.content);
  if (!textPart) fail('上游响应缺少文本内容', 'UPSTREAM_UNEXPECTED_RESPONSE');
  try {
    return JSON.parse(textPart.text);
  } catch {
    fail('上游响应不是有效 JSON', 'UPSTREAM_UNEXPECTED_RESPONSE');
  }
}

function extractList(payload, keys, label) {
  const direct = findArray(payload, keys);
  if (direct) return direct;
  const nestedSource = isRecord(payload) ? payload.data : null;
  const nested = findArray(nestedSource, keys);
  if (nested) return nested;
  fail(`上游 ${label} 响应缺少列表字段`, 'UPSTREAM_UNEXPECTED_RESPONSE');
}

function readTotal(payload, items) {
  const direct = findNumber(payload, TOTAL_KEYS);
  if (direct != null) return direct;
  const nestedSource = isRecord(payload) ? payload.data : null;
  const nested = findNumber(nestedSource, TOTAL_KEYS);
  return nested == null ? items.length : nested;
}

function throwUpstreamError(result) {
  const part = findTextPart(result.content);
  const detail = part ? part.text : '未知错误';
  if (/key|token|auth|unauthor/i.test(detail)) {
    fail(`上游需要凭据: ${detail}`, 'OBJECT_AUTH_REQUIRED');
  }
  fail(`上游返回错误: ${detail}`, 'UPSTREAM_ERROR');
}

function handleResult(result) {
  if (!result) fail('上游未返回结果', 'UPSTREAM_ERROR');
  if (result.isError) throwUpstreamError(result);
  return parsePayload(result);
}

async function callTool(source, args, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    fail(`上游调用失败: ${errorMessage(error)}`, 'UPSTREAM_ERROR');
  }
  return handleResult(result);
}

function buildFeed(type, args, payload, keys, label) {
  const items = extractList(payload, keys, label);
  return {
    type,
    data: {
      query: args,
      total: readTotal(payload, items),
      count: items.length,
      items,
    },
  };
}

function requireCtx(ctx) {
  if (!ctx || !ctx.mcp) fail('缺少 MCP 调用上下文', 'UPSTREAM_ERROR');
  if (typeof ctx.mcp.call !== 'function') fail('MCP 上下文缺少 call 方法', 'UPSTREAM_ERROR');
}

async function resolveAlert(parts, ctx) {
  const args = buildAlertArgs(parts);
  const payload = await callTool('disaster_weather_alerts', args, ctx);
  return buildFeed('alert', args, payload, ALERT_KEYS, '天气预警');
}

async function resolveEarthquake(parts, ctx) {
  const args = buildEarthquakeArgs(parts);
  const payload = await callTool('disaster_earthquakes', args, ctx);
  return buildFeed('earthquake', args, payload, QUAKE_KEYS, '地震');
}

async function resolveEvent(parts, ctx) {
  const args = buildEventArgs(parts);
  const payload = await callTool('disaster_fema_declarations', args, ctx);
  return buildFeed('event', args, payload, EVENT_KEYS, 'FEMA 灾害声明');
}

export async function resolve(address, _options, ctx) {
  requireCtx(ctx);
  const parts = parseRef(address);
  if (parts.type === 'alert') return resolveAlert(parts, ctx);
  if (parts.type === 'earthquake') return resolveEarthquake(parts, ctx);
  if (parts.type === 'event') return resolveEvent(parts, ctx);
  fail(`未知对象类型: ${parts.type}`, 'OBJECT_INVALID_REF');
}
