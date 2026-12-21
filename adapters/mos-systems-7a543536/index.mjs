const ADAPTER = 'mos-systems-7a543536';

const SOURCE = {
  contactGet: 'mos_systems_contact_get',
  contactsSearch: 'mos_systems_contacts_search',
  projectGet: 'mos_systems_project_get',
  projectsList: 'mos_systems_projects_list',
  documentRead: 'mos_systems_document_read',
};

const AUTH_RE = /(kein mos-api-key|no mos api key|authorization|unauthori[sz]ed|api[- ]?key|401|403|forbidden|scope|oauth|anmeldung|login|berechtigung)/i;
const NOT_FOUND_RE = /(not found|nicht gefunden|404|unbekannte (?:id|ressource|artikel)|unknown (?:id|resource|article)|existiert nicht)/i;
const LIST_KEYS = ['items', 'contacts', 'projects', 'results', 'records', 'rows', 'list', 'data'];
const NUMBER_WRAPPERS = ['data', 'pagination', 'page', 'meta', 'result', 'response'];
const CONTACT_ID_FIELDS = ['id', 'contact_id', 'uuid'];
const CONTACT_TEXT_FIELDS = ['name', 'display_name', 'full_name', 'company', 'company_name', 'email', 'email_primary', 'phone', 'mobile'];
const PROJECT_ID_FIELDS = ['id', 'project_id', 'uuid'];
const PROJECT_TEXT_FIELDS = ['name', 'title', 'number', 'code', 'status', 'description'];

function makeError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function invalidRef(message = '无效的引用地址') {
  return makeError('OBJECT_INVALID_REF', message);
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasValue(value) {
  return value !== undefined && value !== null && value !== '';
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function contentText(result) {
  const content = result && result.content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((part) => part && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function parseJsonText(raw) {
  const text = raw.trim();
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {}
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text);
  if (!match) return undefined;
  try {
    return JSON.parse(match[1]);
  } catch {
    return undefined;
  }
}

function decodePayload(result, plainText) {
  if (hasValue(result.structuredContent)) return result.structuredContent;
  const raw = contentText(result);
  if (!raw) return null;
  const parsed = parseJsonText(raw);
  if (parsed !== undefined) return parsed;
  return plainText ? { content: raw } : null;
}

function structuredError(value) {
  if (!isObject(value)) return '';
  const direct = firstString(value.error, value.message, value.code);
  if (direct) return direct;
  const nested = isObject(value.error) ? value.error : {};
  return firstString(nested.message, nested.code, nested.detail);
}

function errorMessage(result) {
  return structuredError(result?.structuredContent) || contentText(result) || '上游工具返回错误';
}

function mapError(message, authRequired) {
  const text = String(message ?? '').trim() || '上游调用失败';
  if (authRequired && AUTH_RE.test(text)) {
    return makeError('OBJECT_AUTH_REQUIRED', `需要有效的 MOS Systems 凭据（MOS.API 模块与相应读取权限）：${text}`);
  }
  if (NOT_FOUND_RE.test(text)) {
    return makeError('OBJECT_NOT_FOUND', `对象不存在：${text}`);
  }
  return makeError('UPSTREAM_ERROR', `上游读取失败：${text}`);
}

function ensureResultObject(result) {
  if (!result || typeof result !== 'object') {
    throw makeError('UPSTREAM_ERROR', '上游返回为空');
  }
  return result;
}

function throwPayloadError(payload, authRequired) {
  if (!isObject(payload)) return;
  const error = payload.error;
  if (typeof error === 'string' && error.trim()) throw mapError(error, authRequired);
  if (isObject(error)) {
    const message = firstString(error.message, error.code, error.detail);
    if (message) throw mapError(message, authRequired);
  }
}

async function callSource(ctx, source, args, authRequired, plainText = false) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    throw mapError(error?.message ?? error, authRequired);
  }
  result = ensureResultObject(result);
  if (result.isError) throw mapError(errorMessage(result), authRequired);
  const payload = decodePayload(result, plainText);
  if (!hasValue(payload)) throw makeError('UPSTREAM_ERROR', '上游返回内容无法解析');
  throwPayloadError(payload, authRequired);
  return payload;
}

function unwrapRecord(value, keys) {
  if (!isObject(value)) return null;
  for (const key of keys) {
    const child = value[key];
    if (isObject(child)) return unwrapRecord(child, keys);
  }
  if (isObject(value.data)) return unwrapRecord(value.data, keys);
  return value;
}

function decodeId(raw) {
  let id;
  try {
    id = decodeURIComponent(raw);
  } catch {
    throw invalidRef('引用中的 ID 编码无效');
  }
  if (!id.trim()) throw invalidRef('引用中的 ID 为空');
  return id;
}

function parseCollection(address, type) {
  if (address === type) return new URLSearchParams();
  const prefix = `${type}?`;
  if (!address.startsWith(prefix)) return null;
  return new URLSearchParams(address.slice(prefix.length));
}

function intParam(params, name, min, max) {
  const raw = params.get(name);
  if (raw === null) return undefined;
  if (raw === '') return undefined;
  if (!/^\d+$/.test(raw)) throw invalidRef(`${name} 必须是非负整数`);
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) throw invalidRef(`${name} 超出安全整数范围`);
  if (value < min) throw invalidRef(`${name} 小于允许的最小值`);
  if (value > max) throw invalidRef(`${name} 大于允许的最大值`);
  return value;
}

function queryText(params, name) {
  const value = params.get(name);
  if (value === null) return undefined;
  const text = value.trim();
  return text || undefined;
}

function put(args, name, value) {
  if (value !== undefined) args[name] = value;
}

function field(record, names) {
  for (const name of names) {
    const value = record[name];
    if (hasValue(value)) return value;
  }
  return undefined;
}

function primitiveText(raw) {
  if (typeof raw === 'number') return String(raw);
  if (typeof raw !== 'string') return '';
  return raw.replace(/\s+/g, ' ').trim();
}

function recordText(record, names) {
  const parts = [];
  for (const name of names) {
    const value = primitiveText(record[name]);
    if (!value) continue;
    if (!parts.includes(value)) parts.push(value);
  }
  return parts.join(' · ');
}

function clip(text, max) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function toRefRecord(type, row, idFields, textFields) {
  if (!isObject(row)) return null;
  const raw = field(row, idFields);
  if (!hasValue(raw)) return null;
  const id = String(raw).trim();
  if (!id) return null;
  const text = clip(recordText(row, textFields) || id, 500);
  return { ref: `${ADAPTER}@${type}=${encodeURIComponent(id)}`, text };
}

function findArray(value, keys, depth = 0) {
  if (Array.isArray(value)) return value;
  if (!isObject(value) || depth > 4) return null;
  for (const key of keys) {
    const found = findArray(value[key], keys, depth + 1);
    if (found) return found;
  }
  return null;
}

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function findNumber(value, name, depth = 0) {
  if (depth > 4 || !isObject(value)) return undefined;
  const direct = finiteNumber(value[name]);
  if (direct !== undefined) return direct;
  for (const key of NUMBER_WRAPPERS) {
    const hit = findNumber(value[key], name, depth + 1);
    if (hit !== undefined) return hit;
  }
  return undefined;
}

function metadataOffset(payload, requestedOffset) {
  const offset = findNumber(payload, 'offset');
  if (offset !== undefined) return offset;
  if (requestedOffset !== undefined) return requestedOffset;
  return 0;
}

function nextOffset(payload, count, requestedLimit, requestedOffset) {
  if (count === 0) return undefined;
  const total = findNumber(payload, 'total');
  const offset = metadataOffset(payload, requestedOffset);
  if (total !== undefined) {
    const next = offset + count;
    return next < total ? next : undefined;
  }
  if (requestedLimit === undefined) return undefined;
  return count < requestedLimit ? undefined : offset + count;
}

function prevOffset(payload, requestedLimit, requestedOffset, count) {
  const offset = metadataOffset(payload, requestedOffset);
  if (offset <= 0) return undefined;
  const limit = findNumber(payload, 'limit');
  const step = limit ?? requestedLimit ?? count;
  if (step <= 0) return 0;
  return Math.max(0, offset - step);
}

function collectionRef(type, params, offset) {
  const query = new URLSearchParams(params);
  if (offset > 0) query.set('offset', String(offset));
  else query.delete('offset');
  const suffix = query.toString();
  return `${ADAPTER}@${type}${suffix ? `?${suffix}` : ''}`;
}

function collectionLinks(type, params, count, requestedLimit, requestedOffset, payload) {
  const links = {};
  const next = nextOffset(payload, count, requestedLimit, requestedOffset);
  if (next !== undefined) links.next = { ref: collectionRef(type, params, next), text: '下一页' };
  const prev = prevOffset(payload, requestedLimit, requestedOffset, count);
  if (prev !== undefined) links.prev = { ref: collectionRef(type, params, prev), text: '上一页' };
  return links;
}

function toCollection(collectionType, itemType, payload, params, requestedLimit, requestedOffset, idFields, textFields) {
  const rows = findArray(payload, LIST_KEYS) ?? [];
  const items = [];
  for (const row of rows) {
    const item = toRefRecord(itemType, row, idFields, textFields);
    if (item) items.push(item);
  }
  const links = collectionLinks(collectionType, params, items.length, requestedLimit, requestedOffset, payload);
  const result = { type: collectionType, data: { items } };
  if (Object.keys(links).length > 0) result.links = links;
  return result;
}

async function getContact(id, ctx) {
  const payload = await callSource(ctx, SOURCE.contactGet, { id }, true);
  const data = unwrapRecord(payload, ['contact', 'item', 'result']);
  if (!isObject(data)) throw makeError('OBJECT_NOT_FOUND', '联系人不存在或响应格式异常');
  return { type: 'contact', data };
}

async function getProject(id, ctx) {
  const payload = await callSource(ctx, SOURCE.projectGet, { id }, true);
  const data = unwrapRecord(payload, ['project', 'item', 'result']);
  if (!isObject(data)) throw makeError('OBJECT_NOT_FOUND', '项目不存在或响应格式异常');
  return { type: 'project', data };
}

async function getDocument(id, ctx) {
  const payload = await callSource(ctx, SOURCE.documentRead, { id }, false, true);
  const data = unwrapRecord(payload, ['document', 'article', 'doc', 'item', 'result']);
  if (!isObject(data)) throw makeError('OBJECT_NOT_FOUND', '文档不存在或响应格式异常');
  return { type: 'document', data };
}

async function listContacts(params, ctx) {
  const args = {};
  put(args, 'q', queryText(params, 'q'));
  const limit = intParam(params, 'limit', 1, 100);
  const offset = intParam(params, 'offset', 0, Number.MAX_SAFE_INTEGER);
  put(args, 'limit', limit);
  put(args, 'offset', offset);
  const payload = await callSource(ctx, SOURCE.contactsSearch, args, true);
  return toCollection('contacts', 'contact', payload, params, limit, offset, CONTACT_ID_FIELDS, CONTACT_TEXT_FIELDS);
}

async function listProjects(params, ctx) {
  const args = {};
  put(args, 'status', queryText(params, 'status'));
  const limit = intParam(params, 'limit', 1, 100);
  const offset = intParam(params, 'offset', 0, Number.MAX_SAFE_INTEGER);
  put(args, 'limit', limit);
  put(args, 'offset', offset);
  const payload = await callSource(ctx, SOURCE.projectsList, args, true);
  return toCollection('projects', 'project', payload, params, limit, offset, PROJECT_ID_FIELDS, PROJECT_TEXT_FIELDS);
}

export async function resolve(address, { signal, version }, ctx) {
  const contact = /^contact=(.+)$/.exec(address);
  if (contact) return getContact(decodeId(contact[1]), ctx);
  const project = /^project=(.+)$/.exec(address);
  if (project) return getProject(decodeId(project[1]), ctx);
  const document = /^document=(.+)$/.exec(address);
  if (document) return getDocument(decodeId(document[1]), ctx);
  const contacts = parseCollection(address, 'contacts');
  if (contacts) return listContacts(contacts, ctx);
  const projects = parseCollection(address, 'projects');
  if (projects) return listProjects(projects, ctx);
  throw invalidRef('未知地址；支持 contact、project、document、contacts、projects');
}
