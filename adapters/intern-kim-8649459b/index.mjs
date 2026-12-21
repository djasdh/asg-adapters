const ADAPTER_ID = 'intern-kim-8649459b';
const REF_PREFIX = `${ADAPTER_ID}@`;

const SRC = {
  mailList: 'internkim_mail_message_list',
  mailRead: 'internkim_mail_message_read',
  mailSearch: 'internkim_mail_message_search',
  messageSearch: 'internkim_message_search',
  messageContext: 'internkim_message_context',
  taskList: 'internkim_task_list',
  companyInfo: 'internkim_company_info_get',
};

const ARRAY_KEYS = [
  'items',
  'results',
  'messages',
  'emails',
  'tasks',
  'records',
  'list',
  'rows',
  'entries',
  'result',
  'data',
];

function makeRef(address) {
  return `${REF_PREFIX}${address}`;
}

function decode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function pick(record, keys) {
  if (!record || typeof record !== 'object') return undefined;
  for (const key of keys) {
    const value = record[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function idValue(value) {
  if (value && typeof value === 'object') return value.id ?? value.name ?? value.uid;
  return value;
}

function textValue(value) {
  if (value == null) return '';
  if (typeof value === 'object') {
    return textValue(value.name ?? value.displayName ?? value.address ?? value.email ?? '');
  }
  return String(value);
}

function refError(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function contentText(raw) {
  if (!raw || !Array.isArray(raw.content)) return undefined;
  const parts = [];
  for (const item of raw.content) {
    if (item && item.type === 'text' && typeof item.text === 'string') parts.push(item.text);
  }
  return parts.length > 0 ? parts.join('\n') : undefined;
}

function toolError(raw) {
  const detail = contentText(raw) || '上游工具返回错误';
  const error = new Error(detail);
  if (/401|403|auth|login|sign\s*in|unauthor/i.test(detail)) {
    error.code = 'OBJECT_AUTH_REQUIRED';
  }
  return error;
}

function parseToolResult(raw) {
  if (!raw) throw new Error('上游无响应');
  if (raw.isError) throw toolError(raw);
  if (raw.structuredContent != null) return raw.structuredContent;
  const text = contentText(raw);
  if (text === undefined) return {};
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function callTool(ctx, source, args) {
  const raw = await ctx.mcp.call(source, args);
  return parseToolResult(raw);
}

function findArray(value, depth = 0) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object' || depth > 2) return null;
  for (const key of ARRAY_KEYS) {
    if (Array.isArray(value[key])) return value[key];
  }
  for (const key of ARRAY_KEYS) {
    const found = findArray(value[key], depth + 1);
    if (found) return found;
  }
  return null;
}

function rowsFrom(data) {
  const found = findArray(data);
  if (found) return found;
  if (typeof data === 'string') {
    if (data.trim()) throw new Error(`上游返回非结构化内容: ${oneLine(data).slice(0, 200)}`);
    return [];
  }
  if (data && typeof data === 'object') return [data];
  return [];
}

function asObject(data) {
  if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  return { value: data ?? null };
}

function inlineRecord(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  return { text: oneLine(value) };
}

function emailAddressParts(record) {
  const mailbox = idValue(pick(record, ['mailbox', 'mailboxId', 'mailboxName', 'folder', 'folderId']));
  const uid = idValue(pick(record, ['uid', 'uidString', 'messageUid', 'id', 'messageId']));
  if (mailbox === undefined || uid === undefined) return null;
  return { mailbox: String(mailbox), uid: String(uid) };
}

function emailRef(parts) {
  return makeRef(`email=mailbox=${encodeURIComponent(parts.mailbox)}&uid=${encodeURIComponent(parts.uid)}`);
}

function emailText(record) {
  const from = textValue(pick(record, ['from', 'sender', 'fromAddress']));
  const subject = textValue(pick(record, ['subject', 'title']));
  const date = textValue(pick(record, ['date', 'sentAt', 'receivedAt']));
  const snippet = textValue(pick(record, ['snippet', 'preview', 'text', 'body']));
  const parts = [from && `From: ${from}`, subject, date, snippet].filter(Boolean);
  return oneLine(parts.join(' | ')) || 'Email';
}

function emailItems(data, limit = Number.POSITIVE_INFINITY) {
  const out = [];
  for (const record of rowsFrom(data)) {
    if (out.length >= limit) break;
    const parts = emailAddressParts(record);
    if (!parts) continue;
    out.push({ ref: emailRef(parts), text: emailText(record) });
  }
  return out;
}

function taskId(record) {
  return idValue(pick(record, ['id', 'taskId', 'task_id']));
}

function taskRef(id) {
  return makeRef(`task=${encodeURIComponent(String(id))}`);
}

function taskText(record) {
  const title = textValue(pick(record, ['title', 'name', 'content', 'summary']));
  const status = textValue(pick(record, ['status', 'state']));
  const due = textValue(pick(record, ['dueDate', 'dueAt', 'deadline', 'due']));
  const parts = [title, status && `status=${status}`, due && `due=${due}`].filter(Boolean);
  return oneLine(parts.join(' | ')) || 'Task';
}

function taskCollection(data) {
  const items = [];
  for (const record of rowsFrom(data)) {
    const id = taskId(record);
    if (id === undefined) continue;
    items.push({ ref: taskRef(id), text: taskText(record) });
  }
  return { items };
}

function findTask(data, id) {
  const wanted = String(id);
  for (const record of rowsFrom(data)) {
    const foundId = taskId(record);
    if (foundId !== undefined && String(foundId) === wanted) return record;
  }
  return null;
}

function messagePage(data, query) {
  const messages = rowsFrom(data).map(inlineRecord);
  return { query, messages };
}

function coerceUid(value) {
  return /^\d+$/.test(value) ? Number(value) : value;
}

async function resolveEmail(ctx, address) {
  if (address === 'email=recent') {
    const raw = await callTool(ctx, SRC.mailList, {});
    return { type: 'email', data: { items: emailItems(raw) } };
  }
  const match = /^email=mailbox=([^&]+)&uid=(.+)$/.exec(address);
  if (!match) throw refError('未知的 email 地址');
  const mailbox = decode(match[1]);
  const uid = decode(match[2]);
  const raw = await callTool(ctx, SRC.mailRead, { mailbox, uid: coerceUid(uid) });
  return { type: 'email', data: asObject(raw) };
}

async function resolveMessage(ctx, address) {
  if (address === 'message=context') {
    const raw = await callTool(ctx, SRC.messageContext, {});
    return { type: 'message', data: { context: asObject(raw) } };
  }
  const match = /^message=search&q=(.*)$/.exec(address);
  if (!match) throw refError('未知的 message 地址');
  const query = decode(match[1]);
  if (!query) throw refError('message 搜索地址缺少查询词');
  const raw = await callTool(ctx, SRC.messageSearch, { query });
  return { type: 'message', data: messagePage(raw, query) };
}

async function resolveTask(ctx, address) {
  if (address === 'task=list') {
    const raw = await callTool(ctx, SRC.taskList, {});
    return { type: 'task', data: taskCollection(raw) };
  }
  const match = /^task=(.+)$/.exec(address);
  if (!match) throw refError('未知的 task 地址');
  const id = decode(match[1]);
  const raw = await callTool(ctx, SRC.taskList, {});
  const record = findTask(raw, id);
  if (!record) throw Object.assign(new Error('未找到指定任务'), { code: 'OBJECT_NOT_FOUND' });
  return { type: 'task', data: record };
}

async function resolveWorkspace(ctx, address) {
  if (address !== 'workspace=current') throw refError('未知的 workspace 地址');
  const raw = await callTool(ctx, SRC.companyInfo, {});
  return { type: 'workspace', data: asObject(raw) };
}

function localAddress(address) {
  if (typeof address !== 'string') throw refError('地址必须是字符串');
  return address.startsWith(REF_PREFIX) ? address.slice(REF_PREFIX.length) : address;
}

export async function resolve(address, _options, ctx) {
  const local = localAddress(address);
  if (local.startsWith('email=')) return resolveEmail(ctx, local);
  if (local.startsWith('message=')) return resolveMessage(ctx, local);
  if (local.startsWith('task=')) return resolveTask(ctx, local);
  if (local.startsWith('workspace=')) return resolveWorkspace(ctx, local);
  throw refError('未知地址');
}

function clampLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 10;
  return Math.min(Math.floor(number), 50);
}

function abortIfCancelled(signal) {
  if (signal && signal.aborted) throw new Error('搜索已取消');
}

function errorMessage(error) {
  if (error && typeof error.message === 'string' && error.message) return error.message;
  return String(error);
}

function taskCandidates(data, query, limit) {
  const out = [];
  const needle = query.toLowerCase();
  for (const record of rowsFrom(data)) {
    if (out.length >= limit) break;
    const id = taskId(record);
    const text = taskText(record);
    const haystack = `${text} ${JSON.stringify(record)}`.toLowerCase();
    if (id === undefined || !haystack.includes(needle)) continue;
    out.push({ ref: taskRef(id), text });
  }
  return out;
}

async function runSearch(query, options, ctx) {
  const started = Date.now();
  try {
    const q = oneLine(query);
    if (!q) throw new Error('查询不能为空');
    abortIfCancelled(options?.signal);
    const limit = clampLimit(options?.recallLimit);
    const mail = await callTool(ctx, SRC.mailSearch, { query: q });
    const results = emailItems(mail, limit);
    if (results.length < limit) {
      abortIfCancelled(options?.signal);
      const tasks = await callTool(ctx, SRC.taskList, {});
      results.push(...taskCandidates(tasks, q, limit - results.length));
    }
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: errorMessage(error) },
    };
  }
}

export const engine = {
  id: 'gateway.search:intern-kim-8649459b',
  group: 'gateway.search',
  name: 'intern-kim-8649459b',
  displayName: 'Intern Kim',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['계약서 메일', '이번 주 업무'],
    },
  ],
  runtime: {
    kind: 'search',
    search: runSearch,
  },
};
