const ADAPTER_ID = 'hi-new-3f45452f';

const RE_UNKNOWN_TOOL = /unknown tool|tool not found|tool does not exist|no such tool|not registered|method not found|tool_not_found|-32601/i;
const RE_INVALID_ARGS = /invalid (?:params|arguments|input)|missing (?:required|argument)|expected .* received|validation|schema|required property/i;
const RE_AUTH = /unauthor|authentic|authorization|bearer|credential|invalid token|missing token|401|403|forbidden/i;
const RE_NOT_FOUND = /not found|no such|does not exist|unknown handle|404|expired|gone|redeemed/i;

const NAME_TOOLS = ['get_profile', 'lookup_handle', 'get_handle', 'get_address', 'lookup_address'];
const SELF_TOOLS = ['whoami', 'get_me', 'get_profile'];
const GROUP_LIST_TOOLS = ['list_groups', 'get_groups'];
const GROUP_GET_TOOLS = ['get_group'];
const MESSAGE_INBOX_TOOLS = ['get_inbox', 'read_inbox', 'list_messages', 'get_messages'];
const MESSAGE_GET_TOOLS = ['get_message', 'read_message'];
const NOTIFICATION_LIST_TOOLS = ['list_notifications', 'get_notifications', 'list_notification_destinations'];

const GROUP_ID_KEYS = ['public_id', 'publicId', 'id', 'group_id', 'groupId'];
const MESSAGE_ID_KEYS = ['id', 'message_id', 'messageId'];
const NOTIFICATION_ID_KEYS = ['id', 'destination_id', 'destinationId'];

const GROUP_LIST_KEYS = ['groups', 'items', 'results'];
const MESSAGE_LIST_KEYS = ['messages', 'items', 'results', 'inbox'];
const NOTIFICATION_LIST_KEYS = ['notifications', 'destinations', 'items', 'results'];

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function makeError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function fail(message, code) {
  throw makeError(message, code);
}

function textOf(result) {
  const content = result?.content;
  if (!Array.isArray(content)) return '';
  const hit = content.find((part) => part && typeof part.text === 'string' && part.text.trim());
  return hit ? hit.text : '';
}

function errorText(result) {
  const text = textOf(result);
  if (text) return text;
  const structured = result?.structuredContent;
  if (!isObject(structured)) return '';
  const message = structured.message ?? structured.error;
  if (typeof message === 'string') return message;
  try {
    return JSON.stringify(structured);
  } catch {
    return '';
  }
}

function errorFor(message) {
  const text = message || '未知上游错误';
  if (RE_AUTH.test(text)) return makeError(`hi.new 鉴权失败或缺少凭据：${text}`, 'OBJECT_AUTH_REQUIRED');
  if (RE_NOT_FOUND.test(text)) return makeError(`hi.new 对象不存在或不可用：${text}`, 'OBJECT_NOT_FOUND');
  return makeError(`hi.new 读取失败：${text}`, 'UPSTREAM_ERROR');
}

function payload(result) {
  if (!isObject(result)) fail('上游响应格式无效', 'UPSTREAM_INVALID_RESPONSE');
  if (result.isError) throw errorFor(errorText(result) || '上游调用失败');
  if (isObject(result.structuredContent)) return result.structuredContent;
  const text = textOf(result);
  if (!text) fail('上游返回空响应', 'UPSTREAM_INVALID_RESPONSE');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function judgeFailure(message) {
  if (RE_UNKNOWN_TOOL.test(message) || RE_INVALID_ARGS.test(message)) {
    return { ok: false, retry: true, error: makeError(message || '上游工具不可用', 'UPSTREAM_TOOL_UNAVAILABLE') };
  }
  return { ok: false, retry: false, error: errorFor(message) };
}

async function tryCall(ctx, attempt) {
  let result;
  try {
    result = await ctx.mcp.call(attempt.tool, attempt.args);
  } catch (error) {
    const message = [error?.code, error?.message].filter(Boolean).join(' ');
    return judgeFailure(message || String(error));
  }
  if (!isObject(result)) {
    return { ok: false, retry: false, error: makeError('上游响应格式无效', 'UPSTREAM_INVALID_RESPONSE') };
  }
  if (result.isError) return judgeFailure(errorText(result) || '上游调用失败');
  try {
    return { ok: true, value: payload(result) };
  } catch (error) {
    return { ok: false, retry: false, error };
  }
}

async function callAny(ctx, attempts) {
  if (!ctx?.mcp || typeof ctx.mcp.call !== 'function') {
    fail('缺少 MCP 调用上下文', 'UPSTREAM_UNAVAILABLE');
  }
  let lastError = null;
  for (const attempt of attempts) {
    const outcome = await tryCall(ctx, attempt);
    if (outcome.ok) return outcome.value;
    lastError = outcome.error;
    if (!outcome.retry) break;
  }
  throw lastError ?? makeError('没有可用的只读上游工具', 'UPSTREAM_TOOL_UNAVAILABLE');
}

function attempts(tools, variants) {
  const out = [];
  for (const tool of tools) {
    for (const args of variants) out.push({ tool, args });
  }
  return out;
}

function pageArgs(cursor) {
  if (!cursor) return [{}];
  return [{ cursor }, { next_cursor: cursor }, { after: cursor }];
}

function listOf(value, keys) {
  if (Array.isArray(value)) return value;
  if (!isObject(value)) return [];
  for (const key of [...keys, 'data', 'result', 'value']) {
    if (Array.isArray(value[key])) return value[key];
  }
  for (const key of ['data', 'result']) {
    if (isObject(value[key])) return listOf(value[key], keys);
  }
  return [];
}

function firstObject(...values) {
  for (const value of values) {
    if (isObject(value)) return value;
  }
  return null;
}

function idOf(row, keys) {
  if (!isObject(row)) return null;
  for (const key of keys) {
    const value = row[key];
    if (typeof value === 'string' && value) return value;
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return null;
}

function cursorValue(value) {
  if (typeof value === 'string' && value && !/^https?:\/\//i.test(value)) return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (isObject(value) && (typeof value.cursor === 'string' || typeof value.cursor === 'number')) {
    return String(value.cursor);
  }
  return null;
}

function nextCursorOf(payload) {
  const roots = [payload, payload?.data, payload?.pagination, payload?.links].filter(isObject);
  const keys = ['nextCursor', 'next_cursor', 'next', 'nextPage', 'next_page'];
  for (const root of roots) {
    for (const key of keys) {
      const found = cursorValue(root[key]);
      if (found) return found;
    }
  }
  return null;
}

function totalOf(payload) {
  return [
    payload?.total,
    payload?.count,
    payload?.total_count,
    payload?.data?.total,
    payload?.data?.count,
    payload?.pagination?.total
  ].find((value) => typeof value === 'number' && Number.isFinite(value));
}

function makeRef(type, value, cursor) {
  let ref = `${ADAPTER_ID}@${type}=${encodeURIComponent(String(value))}`;
  if (cursor) ref += `&cursor=${encodeURIComponent(String(cursor))}`;
  return ref;
}

function summary(value, fallback) {
  if (typeof value === 'string' && value.trim()) return value.replace(/\s+/g, ' ').slice(0, 800);
  try {
    const text = JSON.stringify(value).replace(/\s+/g, ' ');
    return text.length > 800 ? `${text.slice(0, 797)}...` : text;
  } catch {
    return fallback;
  }
}

function itemFor(type, row, idKeys) {
  if (!isObject(row)) return null;
  const id = idOf(row, idKeys);
  if (!id) return null;
  return { ref: makeRef(type, id), text: summary(row, `${type} ${id}`) };
}

function collection(type, selector, rows, payload, idKeys) {
  const items = rows.map((row) => itemFor(type, row, idKeys)).filter(Boolean);
  const data = { items };
  const total = totalOf(payload);
  if (total !== undefined) data.total = total;
  const next = nextCursorOf(payload);
  if (!next) return { type, data };
  return { type, data, links: { next: { ref: makeRef(type, selector, next), text: '下一页' } } };
}

function parseAddress(address) {
  if (typeof address !== 'string' || !address) fail('未知地址', 'OBJECT_INVALID_REF');
  let params;
  try {
    params = new URLSearchParams(address);
  } catch {
    fail('未知地址', 'OBJECT_INVALID_REF');
  }
  const types = ['address', 'group', 'message', 'notification'];
  const present = types.filter((type) => params.has(type));
  if (present.length !== 1) fail('未知地址', 'OBJECT_INVALID_REF');
  const type = present[0];
  const value = params.get(type);
  if (!value) fail('未知地址', 'OBJECT_INVALID_REF');
  return { type, value, cursor: params.get('cursor') || undefined };
}

function extractAddress(payload) {
  const root = isObject(payload?.data) ? payload.data : payload;
  const row = firstObject(root?.handle, root?.address, root?.profile, root?.me, root?.bot, root?.user, root);
  if (!row || (!row.name && !row.handle && !row.public_key && !row.publicKey)) {
    fail('上游未返回可识别的地址对象', 'UPSTREAM_INVALID_RESPONSE');
  }
  return row;
}

function extractMessage(payload) {
  const root = isObject(payload?.data) ? payload.data : payload;
  const row = firstObject(root?.message, root?.item, root);
  if (!row || (!idOf(row, MESSAGE_ID_KEYS) && !row.body && !row.enc)) return null;
  return row;
}

function extractGroup(payload) {
  const root = isObject(payload?.data) ? payload.data : payload;
  const row = firstObject(root?.group, root?.item, root);
  return row && idOf(row, GROUP_ID_KEYS) ? row : null;
}

function addLink(links, name, type, value, text) {
  if (typeof value !== 'string' || !value) return;
  links[name] = { ref: makeRef(type, value), text };
}

function messageLinks(row) {
  const links = {};
  addLink(links, 'from', 'address', row.from ?? row.from_name ?? row.sender, '发送者');
  addLink(links, 'to', 'address', row.to ?? row.to_name ?? row.recipient, '接收者');
  addLink(links, 'group', 'group', row.group_public_id ?? row.groupPublicId, '所属群组');
  return Object.keys(links).length ? links : undefined;
}

async function fetchPage(ctx, tools, keys, cursor) {
  const result = await callAny(ctx, attempts(tools, pageArgs(cursor)));
  return { payload: result, rows: listOf(result, keys) };
}

async function resolveAddress(query, ctx) {
  const isSelf = query.value === 'me' || query.value === 'self';
  const variants = isSelf ? [{}] : [{ name: query.value }, { handle: query.value }, { address: query.value }];
  const tools = isSelf ? SELF_TOOLS : NAME_TOOLS;
  const result = await callAny(ctx, attempts(tools, variants));
  return { type: 'address', data: extractAddress(result) };
}

async function getDirectGroup(ctx, id) {
  const variants = [{ public_id: id }, { publicId: id }, { group: id }, { id }];
  try {
    return extractGroup(await callAny(ctx, attempts(GROUP_GET_TOOLS, variants)));
  } catch (error) {
    if (error.code === 'OBJECT_AUTH_REQUIRED') throw error;
    return null;
  }
}

async function resolveGroup(query, ctx) {
  if (query.value !== 'list') {
    const direct = await getDirectGroup(ctx, query.value);
    if (direct) return { type: 'group', data: direct };
  }
  const page = await fetchPage(ctx, GROUP_LIST_TOOLS, GROUP_LIST_KEYS, query.cursor);
  if (query.value === 'list') return collection('group', 'list', page.rows, page.payload, GROUP_ID_KEYS);
  const row = page.rows.find((item) => idOf(item, GROUP_ID_KEYS) === query.value);
  if (!row) fail(`未找到群组 ${query.value}`, 'OBJECT_NOT_FOUND');
  return { type: 'group', data: row };
}

async function getDirectMessage(ctx, id) {
  const numeric = Number(id);
  const value = Number.isSafeInteger(numeric) && String(numeric) === id ? numeric : id;
  const variants = [{ id: value }, { id }, { message_id: value }, { messageId: id }];
  try {
    return extractMessage(await callAny(ctx, attempts(MESSAGE_GET_TOOLS, variants)));
  } catch (error) {
    if (error.code === 'OBJECT_AUTH_REQUIRED') throw error;
    return null;
  }
}

async function resolveMessage(query, ctx) {
  if (query.value !== 'inbox') {
    const direct = await getDirectMessage(ctx, query.value);
    if (direct) return { type: 'message', data: direct, links: messageLinks(direct) };
  }
  const page = await fetchPage(ctx, MESSAGE_INBOX_TOOLS, MESSAGE_LIST_KEYS, query.cursor);
  if (query.value === 'inbox') return collection('message', 'inbox', page.rows, page.payload, MESSAGE_ID_KEYS);
  const row = page.rows.find((item) => idOf(item, MESSAGE_ID_KEYS) === query.value);
  if (!row) fail(`未找到消息 ${query.value}`, 'OBJECT_NOT_FOUND');
  return { type: 'message', data: row, links: messageLinks(row) };
}

async function resolveNotification(query, ctx) {
  const page = await fetchPage(ctx, NOTIFICATION_LIST_TOOLS, NOTIFICATION_LIST_KEYS, query.cursor);
  if (query.value === 'list') {
    return collection('notification', 'list', page.rows, page.payload, NOTIFICATION_ID_KEYS);
  }
  const row = page.rows.find((item) => idOf(item, NOTIFICATION_ID_KEYS) === query.value);
  if (!row) fail(`未找到通知目标 ${query.value}`, 'OBJECT_NOT_FOUND');
  return { type: 'notification', data: row };
}

export async function resolve(address, options, ctx) {
  const query = parseAddress(address);
  if (query.type === 'address') return resolveAddress(query, ctx);
  if (query.type === 'group') return resolveGroup(query, ctx);
  if (query.type === 'message') return resolveMessage(query, ctx);
  if (query.type === 'notification') return resolveNotification(query, ctx);
  fail('未知地址', 'OBJECT_INVALID_REF');
}
