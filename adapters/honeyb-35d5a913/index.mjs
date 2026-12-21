const ADAPTER = 'honeyb-35d5a913';
const TOOL_ENGINES = 'list_engines_and_prices';
const TOOL_BALANCE = 'get_balance';

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  throw error;
}

function parsePayload(result) {
  if (result && result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content.find((part) => part?.type === 'text' && typeof part.text === 'string')?.text;
  if (typeof text !== 'string') fail('上游未返回可解析内容');
  try {
    return JSON.parse(text);
  } catch {
    fail('上游响应不是 JSON');
  }
}

function looksLikeAuthError(text) {
  return /401|unauthori[sz]ed|api[ _-]?key|bearer|credential/i.test(text);
}

async function callTool(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    if (looksLikeAuthError(String(error?.message || ''))) {
      fail('Honeyb 需要有效 API 密钥', 'OBJECT_AUTH_REQUIRED');
    }
    throw error;
  }
  if (result?.isError) {
    const content = Array.isArray(result.content) ? result.content : [];
    const text = content.map((part) => part?.text || '').join(' ').trim();
    if (looksLikeAuthError(text)) fail('Honeyb 需要有效 API 密钥', 'OBJECT_AUTH_REQUIRED');
    fail(`上游工具 ${tool} 调用失败${text ? `：${text.slice(0, 300)}` : ''}`);
  }
  return parsePayload(result);
}

function objectEntries(value) {
  if (Array.isArray(value)) return value.filter(isObject);
  if (!isObject(value)) return [];
  return Object.entries(value).map(([key, item]) =>
    isObject(item) ? { id: key, ...item } : { id: key, name: String(item) }
  );
}

function findEntries(data, keys) {
  for (const key of keys) {
    const entries = objectEntries(data[key]);
    if (entries.length) return entries;
  }
  return [];
}

function firstEntries(data) {
  for (const value of Object.values(data)) {
    const entries = objectEntries(value);
    if (entries.length) return entries;
  }
  return [];
}

function extractEngines(data) {
  if (Array.isArray(data)) return data.filter(isObject);
  if (!isObject(data)) return [];
  const preferred = findEntries(data, ['engines', 'models', 'items', 'data', 'result']);
  if (preferred.length) return preferred;
  return firstEntries(data);
}

function engineId(item) {
  if (!isObject(item)) return null;
  for (const key of ['id', 'engine', 'key', 'slug']) {
    const value = item[key];
    if (typeof value === 'number') return String(value);
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return typeof item.name === 'string' && item.name.trim() ? item.name.trim() : null;
}

function modelRef(id) {
  return `${ADAPTER}@model=${encodeURIComponent(id)}`;
}

function modelText(item, id) {
  for (const key of ['name', 'title', 'displayName', 'id']) {
    if (typeof item[key] === 'string' && item[key].trim()) return item[key].trim();
  }
  return id;
}

function buildModelCollection(data) {
  const engines = extractEngines(data);
  if (!engines.length) fail('上游引擎列表为空或格式无法识别');
  const seen = new Set();
  const items = [];
  for (const engine of engines) {
    const id = engineId(engine);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    items.push({ ref: modelRef(id), text: modelText(engine, id) });
  }
  if (!items.length) fail('上游引擎条目缺少可用标识');
  return { items };
}

async function resolveModel(raw, ctx) {
  const data = await callTool(ctx, TOOL_ENGINES, {});
  if (raw === '' || raw === '*') {
    return { type: 'model', data: buildModelCollection(data) };
  }
  let id = raw;
  try {
    id = decodeURIComponent(raw);
  } catch {
    id = raw;
  }
  const found = extractEngines(data).find((engine) => engineId(engine) === id);
  if (!found) fail(`未找到引擎 ${id}`, 'OBJECT_NOT_FOUND');
  return { type: 'model', data: found };
}

async function resolveApi(raw, ctx) {
  if (raw !== 'balance') fail('api 对象仅支持 api=balance', 'OBJECT_INVALID_REF');
  const data = await callTool(ctx, TOOL_BALANCE, {});
  if (data === null || data === undefined) fail('上游未返回账户额度');
  return { type: 'api', data };
}

export async function resolve(address, { signal, version }, ctx) {
  const match = /^([a-z]+)(?:=(.*))?$/.exec(address);
  if (!match) fail('未知地址', 'OBJECT_INVALID_REF');
  const type = match[1];
  const raw = match[2] ?? '';
  if (type === 'model') return resolveModel(raw, ctx);
  if (type === 'api') return resolveApi(raw, ctx);
  fail('未知地址', 'OBJECT_INVALID_REF');
}
