const ADAPTER_ID = 'madops-b9f6c7b8';

const OBJECTS = Object.freeze({
  agency: Object.freeze({ get: 'madops_accounts_get', list: 'madops_accounts_list' }),
  contact: Object.freeze({ get: 'madops_contacts_get', list: 'madops_contacts_list' }),
  email: Object.freeze({ get: 'madops_email_log_get', list: 'madops_email_log_list' }),
  workflow: Object.freeze({ get: 'madops_workflows_get', list: 'madops_workflows_list' }),
});

const ID_KEYS = ['id', 'uuid', 'key', 'contactId', 'emailId', 'workflowId', 'accountId', 'messageId'];
const LABEL_KEYS = ['name', 'title', 'subject', 'email', 'address', 'displayName', 'label', 'key'];
const ROW_KEYS = ['items', 'results', 'records', 'rows', 'contacts', 'emails', 'workflows', 'accounts'];

function fail(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function contentText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  const part = result.content.find((item) => item && item.type === 'text' && typeof item.text === 'string');
  return part ? part.text : '';
}

function decodeResult(result) {
  if (result.structuredContent !== undefined && result.structuredContent !== null) return result.structuredContent;
  const text = contentText(result);
  if (!text) throw fail('上游返回了空内容', 'UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游返回的不是 JSON', 'UPSTREAM_ERROR');
  }
}

function errorCode(message) {
  if (/not[\s_-]?found|404|不存在/i.test(message)) return 'OBJECT_NOT_FOUND';
  if (/auth|unauthor|forbidden|401|403|oauth|token/i.test(message)) return 'OBJECT_AUTH_REQUIRED';
  return 'UPSTREAM_ERROR';
}

async function callSource(source, args, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw fail(`上游调用失败：${message}`, errorCode(message));
  }
  if (!result) throw fail('上游没有返回结果', 'UPSTREAM_ERROR');
  if (result.isError) {
    const message = contentText(result) || '上游工具返回错误';
    throw fail(`上游调用失败：${message}`, errorCode(message));
  }
  return decodeResult(result);
}

function payloadData(payload) {
  if (payload && typeof payload === 'object' && !Array.isArray(payload) && payload.data && typeof payload.data === 'object') {
    return payload.data;
  }
  return payload;
}

function firstArray(value, keys) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return null;
  for (const key of keys) {
    if (Array.isArray(value[key])) return value[key];
  }
  return null;
}

function rowsOf(page) {
  const rows = firstArray(page, ROW_KEYS);
  if (!rows) throw fail('上游列表响应中没有可识别的记录数组', 'UPSTREAM_ERROR');
  return rows;
}

function idOf(row) {
  if (typeof row === 'string' || typeof row === 'number') return String(row);
  if (!row || typeof row !== 'object') return null;
  for (const key of ID_KEYS) {
    const value = row[key];
    if (typeof value === 'string' && value !== '') return value;
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return null;
}

function labelOf(row) {
  if (!row || typeof row !== 'object') return '';
  for (const key of LABEL_KEYS) {
    const value = row[key];
    if (typeof value === 'string' && value.trim() !== '') return value.trim();
  }
  return '';
}

function itemRef(type, row) {
  const id = idOf(row);
  if (!id) throw fail(`上游返回的 ${type} 记录缺少可寻址标识`, 'UPSTREAM_ERROR');
  const ref = `${ADAPTER_ID}@${type}=${encodeURIComponent(id)}`;
  const text = labelOf(row);
  return text ? { ref, text } : { ref };
}

function cursorOf(value) {
  if (!value || typeof value !== 'object') return null;
  const cursor = value.nextCursor ?? value.next_cursor ?? value.cursor ?? value.next;
  return typeof cursor === 'string' && cursor !== '' ? cursor : null;
}

function nextLink(type, value) {
  const cursor = cursorOf(value);
  if (!cursor) return null;
  return { ref: `${ADAPTER_ID}@${type}=list:${encodeURIComponent(cursor)}`, text: '下一页' };
}

function decodePart(text, message) {
  try {
    return decodeURIComponent(text);
  } catch {
    throw fail(message, 'OBJECT_INVALID_REF');
  }
}

function parseListValue(type, value) {
  if (value === 'list') return { type, mode: 'list' };
  if (!value.startsWith('list:')) return null;
  const cursor = decodePart(value.slice(5), '翻页游标编码无效');
  if (!cursor) throw fail('翻页游标为空', 'OBJECT_INVALID_REF');
  return { type, mode: 'list', cursor };
}

function parseAddress(address) {
  const text = typeof address === 'string' ? address : '';
  const at = text.indexOf('=');
  if (at <= 0) throw fail('未知地址', 'OBJECT_INVALID_REF');
  const type = text.slice(0, at);
  const value = text.slice(at + 1);
  if (!Object.hasOwn(OBJECTS, type)) throw fail('未知对象类型', 'OBJECT_INVALID_REF');
  const page = parseListValue(type, value);
  if (page) return page;
  const id = decodePart(value, '对象标识编码无效');
  if (!id || id.length > 300) throw fail('对象标识无效', 'OBJECT_INVALID_REF');
  return { type, mode: 'get', id };
}

async function readOne(type, id, ctx) {
  const payload = await callSource(OBJECTS[type].get, { id }, ctx);
  const data = payloadData(payload);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw fail('上游没有返回对象数据', 'OBJECT_NOT_FOUND');
  }
  return { type, data };
}

async function readList(type, cursor, ctx) {
  const args = cursor ? { limit: 20, cursor } : { limit: 20 };
  const payload = await callSource(OBJECTS[type].list, args, ctx);
  const page = payloadData(payload);
  const items = rowsOf(page).map((row) => itemRef(type, row));
  const next = nextLink(type, payload) ?? nextLink(type, page);
  const result = { type, data: { items } };
  if (next) result.links = { next };
  return result;
}

export async function resolve(address, _options, ctx) {
  const target = parseAddress(address);
  return target.mode === 'list'
    ? readList(target.type, target.cursor, ctx)
    : readOne(target.type, target.id, ctx);
}
