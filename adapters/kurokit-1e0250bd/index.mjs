const ADAPTER = 'kurokit-1e0250bd';
const SRC_EVENTS = 'kurokit_get_events';
const SRC_MONITORS = 'kurokit_list_monitors';
const AUTH_HINT = 'KuroKit 需要账户凭据；请提供只读令牌 KUROKIT_TOKEN（scope mcp:read）或使用上游 OAuth。';
const EVENT_KEYS = ['events', 'changes', 'records', 'items', 'results'];
const MONITOR_KEYS = ['monitors', 'watches', 'records', 'items', 'results'];

function makeError(message, code) {
  return Object.assign(new Error(message), code ? { code } : {});
}

function errorMessage(value) {
  const blocks = Array.isArray(value?.content) ? value.content : [];
  const text = blocks
    .map(block => block?.text)
    .find(item => typeof item === 'string' && item.trim());
  return String(value?.message || text || value || '').slice(0, 500);
}

function authRelated(message) {
  return /unauthor|forbidden|not.?authorized|401|403|token|oauth|scope|login|sign.?in/i.test(message);
}

function upstreamFailure(value) {
  const message = errorMessage(value);
  if (authRelated(message)) {
    return makeError(`${AUTH_HINT} 上游信息：${message}`, 'OBJECT_AUTH_REQUIRED');
  }
  return makeError(`KuroKit 上游读取失败：${message || '未知错误'}`);
}

async function callSource(source, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(source, {});
  } catch (error) {
    throw upstreamFailure(error);
  }
  if (result?.isError) throw upstreamFailure(result);
  return result;
}

function decodeResult(result) {
  if (result?.structuredContent != null) return result.structuredContent;
  const blocks = Array.isArray(result?.content) ? result.content : [];
  const text = blocks.map(block => block?.text).find(item => typeof item === 'string');
  if (!text) throw makeError('KuroKit 上游未返回可解析内容');
  try {
    return JSON.parse(text);
  } catch {
    throw makeError('KuroKit 上游返回了非 JSON 内容');
  }
}

function findArray(value, keys, depth = 0) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object' || depth > 2) return null;
  for (const key of keys) {
    if (Array.isArray(value[key])) return value[key];
  }
  for (const key of ['data', 'result', 'payload']) {
    const nested = findArray(value[key], keys, depth + 1);
    if (nested) return nested;
  }
  return null;
}

async function fetchEventList(ctx) {
  const result = await callSource(SRC_EVENTS, ctx);
  const list = findArray(decodeResult(result), EVENT_KEYS);
  if (!list) throw makeError('KuroKit getEvents 返回格式无法识别');
  return list;
}

async function fetchMonitors(ctx) {
  const result = await callSource(SRC_MONITORS, ctx);
  const list = findArray(decodeResult(result), MONITOR_KEYS);
  if (!list) throw makeError('KuroKit listMonitors 返回格式无法识别');
  return list;
}

function recordId(record) {
  if (!record || typeof record !== 'object') return null;
  for (const key of ['id', '_id', 'eventId', 'monitorId', 'uuid']) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return null;
}

function recordText(record) {
  if (typeof record === 'string') return record.slice(0, 500);
  if (!record || typeof record !== 'object') return String(record ?? '').slice(0, 500);
  for (const key of ['title', 'summary', 'message', 'name', 'description', 'text', 'url']) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 500);
  }
  try {
    return JSON.stringify(record).slice(0, 500);
  } catch {
    return '';
  }
}

function decodeId(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

const KIND_KEYS = ['type', 'kind', 'source', 'sourceType', 'monitorType', 'watchType', 'category', 'provider'];

function monitorKind(record) {
  if (!record || typeof record !== 'object') return '';
  const containers = [record, record.config, record.source, record.spec, record.watch];
  for (const container of containers) {
    if (!container || typeof container !== 'object') continue;
    for (const key of KIND_KEYS) {
      const value = container[key];
      if (typeof value === 'string' && value.trim()) return value.trim().toLowerCase();
    }
  }
  return '';
}

function matchesKind(type, kind) {
  if (!kind) return false;
  if (type === 'rss-feed') return /rss|feed/.test(kind);
  return /api|official/.test(kind);
}

async function listEventCollection(ctx) {
  const list = await fetchEventList(ctx);
  const items = [];
  for (const record of list) {
    const id = recordId(record);
    if (id) {
      items.push({
        ref: `${ADAPTER}@event=${encodeURIComponent(id)}`,
        text: recordText(record)
      });
    }
  }
  return { type: 'collection', data: { items } };
}

async function resolveEvent(id, ctx) {
  const list = await fetchEventList(ctx);
  const record = list.find(item => recordId(item) === id);
  if (!record) throw makeError(`未找到 KuroKit 事件：${id}`, 'OBJECT_NOT_FOUND');
  return { type: 'event', data: record };
}

async function resolveMonitor(type, id, ctx) {
  const list = await fetchMonitors(ctx);
  const record = list.find(item => recordId(item) === id);
  if (!record) throw makeError(`未找到 KuroKit ${type} 监视：${id}`, 'OBJECT_NOT_FOUND');
  if (!matchesKind(type, monitorKind(record))) {
    throw makeError(`监视 ${id} 不是 ${type} 类型`, 'OBJECT_NOT_FOUND');
  }
  return { type, data: record };
}

export async function resolve(address, { signal } = {}, ctx) {
  if (signal?.aborted) throw makeError('请求已取消');
  if (/^events$/.test(address)) return listEventCollection(ctx);
  let match = /^event=(.+)$/.exec(address);
  if (match) return resolveEvent(decodeId(match[1]), ctx);
  match = /^rss-feed=(.+)$/.exec(address);
  if (match) return resolveMonitor('rss-feed', decodeId(match[1]), ctx);
  match = /^api=(.+)$/.exec(address);
  if (match) return resolveMonitor('api', decodeId(match[1]), ctx);
  throw makeError('无法识别的 KuroKit 地址', 'OBJECT_INVALID_REF');
}
