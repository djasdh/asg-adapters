const ADAPTER_ID = 'mumo-729115e0';

const AUTH_RE = /unauthori[sz]ed|forbidden|api[\s_-]?key|bearer|401|403|mmo_live_|authentication|credential|missing.*key/i;
const NOT_FOUND_RE = /not[\s_-]*found|no such|does not exist|unknown (?:session|model)|404/i;
const AUTH_MESSAGE = 'mumo 工具调用需要有效的 MUMO_API_KEY（Bearer mmo_live_…）；请配置环境变量后重试';

const MODEL_ID_KEYS = ['id', 'model_id', 'modelId', 'model', 'slug', 'key'];
const MODEL_NAME_KEYS = ['name', 'display_name', 'displayName', 'label', 'title'];
const MODEL_FAMILY_KEYS = ['family', 'family_name', 'familyName'];

function fail(code, message, cause) {
  const error = new Error(message);
  error.code = code;
  if (cause !== undefined) error.cause = cause;
  return error;
}

function isTraversableObject(value) {
  return value !== null && typeof value === 'object';
}

function stringProp(object, keys) {
  for (const key of keys) {
    const value = object[key];
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed) return trimmed;
    }
  }
  return '';
}

function modelId(record) {
  return stringProp(record, MODEL_ID_KEYS);
}

function modelName(record) {
  return stringProp(record, MODEL_NAME_KEYS);
}

function modelFamily(record) {
  return stringProp(record, MODEL_FAMILY_KEYS);
}

function textOf(result) {
  const content = result?.content;
  if (!Array.isArray(content)) return '';
  const texts = [];
  for (const part of content) {
    if (part?.type === 'text' && typeof part.text === 'string') texts.push(part.text);
  }
  return texts.join('\n');
}

function toolFailure(result) {
  const text = textOf(result).trim();
  if (AUTH_RE.test(text)) return fail('OBJECT_AUTH_REQUIRED', AUTH_MESSAGE);
  if (NOT_FOUND_RE.test(text)) {
    return fail('OBJECT_NOT_FOUND', text ? `mumo 未找到对象：${text.slice(0, 200)}` : 'mumo 未找到对象');
  }
  return fail('UPSTREAM_ERROR', text ? `mumo 工具返回错误：${text.slice(0, 300)}` : 'mumo 工具返回错误');
}

function payloadOf(result) {
  if (result?.isError) throw toolFailure(result);
  const structured = result?.structuredContent;
  if (structured !== undefined && structured !== null) return structured;
  const text = textOf(result).trim();
  if (!text) throw fail('UPSTREAM_INVALID_RESPONSE', 'mumo 返回空内容');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('UPSTREAM_INVALID_RESPONSE', 'mumo 返回的文本不是合法 JSON');
  }
}

function transportFailure(error) {
  const message = error?.message ? String(error.message) : String(error);
  if (AUTH_RE.test(message)) return fail('OBJECT_AUTH_REQUIRED', AUTH_MESSAGE, error);
  return fail('UPSTREAM_UNAVAILABLE', `调用 mumo 失败：${message.slice(0, 300)}`, error);
}

async function invoke(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    throw transportFailure(error);
  }
  return payloadOf(result);
}

function parseRef(address, type) {
  const prefix = `${type}=`;
  if (typeof address !== 'string' || !address.startsWith(prefix)) {
    throw fail('OBJECT_INVALID_REF', `不是有效的 ${ADAPTER_ID} ${type} 地址`);
  }
  const raw = address.slice(prefix.length);
  let value;
  try {
    value = decodeURIComponent(raw);
  } catch {
    throw fail('OBJECT_INVALID_REF', `地址中的 ${type} 标识无法解码`);
  }
  value = value.trim();
  if (!value) throw fail('OBJECT_INVALID_REF', `${type} 标识不能为空`);
  return value;
}

function asObject(value, label) {
  if (!isTraversableObject(value) || Array.isArray(value)) {
    throw fail('UPSTREAM_INVALID_RESPONSE', `mumo ${label} 返回的不是对象`);
  }
  if (Object.keys(value).length === 0) {
    throw fail('UPSTREAM_INVALID_RESPONSE', `mumo ${label} 返回了空对象`);
  }
  return value;
}

function equalsToken(value, token) {
  return value.toLowerCase() === token.toLowerCase();
}

function hasObjectArray(record) {
  for (const value of Object.values(record)) {
    if (!Array.isArray(value)) continue;
    if (value.some(isTraversableObject)) return true;
  }
  return false;
}

function isModelCandidate(record) {
  if (hasObjectArray(record)) return false;
  return Boolean(modelId(record) || modelName(record));
}

function pushEntryChildren(stack, values, family) {
  for (const value of values) {
    if (isTraversableObject(value)) stack.push({ node: value, family });
  }
}

function visitModelNode(node, inheritedFamily, entries, stack) {
  const family = modelFamily(node) || inheritedFamily;
  if (isModelCandidate(node)) entries.push({ record: node, family });
  pushEntryChildren(stack, Object.values(node), family);
}

function collectModelEntries(root) {
  const entries = [];
  const stack = [{ node: root, family: '' }];
  const seen = new Set();
  while (stack.length > 0) {
    const current = stack.pop();
    const node = current.node;
    if (!isTraversableObject(node)) continue;
    if (seen.has(node)) continue;
    seen.add(node);
    if (Array.isArray(node)) {
      pushEntryChildren(stack, node, current.family);
      continue;
    }
    visitModelNode(node, current.family, entries, stack);
  }
  return entries;
}

function identityMatches(record, token) {
  const id = modelId(record);
  if (id && equalsToken(id, token)) return true;
  const name = modelName(record);
  return Boolean(name && equalsToken(name, token));
}

function findModel(entries, token) {
  const byIdentity = entries.find((entry) => identityMatches(entry.record, token));
  if (byIdentity) return byIdentity;
  return entries.find((entry) => entry.family && equalsToken(entry.family, token));
}

async function resolveChat(address, ctx) {
  const sessionId = parseRef(address, 'chat');
  const data = await invoke(ctx, 'get_session', { session_id: sessionId });
  return { type: 'chat', data: asObject(data, 'get_session') };
}

async function resolveModel(address, ctx) {
  const token = parseRef(address, 'model');
  const data = await invoke(ctx, 'list_models', {});
  const entries = collectModelEntries(data);
  const found = findModel(entries, token);
  if (!found) throw fail('OBJECT_NOT_FOUND', `未找到模型“${token}”`);
  return { type: 'model', data: found.record };
}

export async function resolve(address, options, ctx) {
  const value = typeof address === 'string' ? address : '';
  if (value.startsWith('chat=')) return resolveChat(value, ctx);
  if (value.startsWith('model=')) return resolveModel(value, ctx);
  throw fail('OBJECT_INVALID_REF', `未知的 ${ADAPTER_ID} 地址`);
}
