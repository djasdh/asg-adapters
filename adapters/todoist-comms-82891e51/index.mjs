const ADAPTER = 'todoist-comms-82891e51';

const DETAIL = {
  thread: { tool: 'loadThread', arg: 'threadId', field: 'thread' },
  conversation: { tool: 'loadConversation', arg: 'conversationId', field: 'conversation' },
};

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function fail(message, code) {
  throw Object.assign(new Error(message), { code });
}

function toolText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const part = content.find((entry) => entry && entry.type === 'text' && typeof entry.text === 'string');
  return part ? part.text : '';
}

function payload(result) {
  if (!result) fail('上游未返回结果', 'OBJECT_INVALID_RESPONSE');
  if (result.isError) {
    const message = oneLine(toolText(result)) || '上游工具返回错误';
    const code = /auth|unauthor|token|sign.?in|oauth|401|403/i.test(message)
      ? 'OBJECT_AUTH_REQUIRED'
      : 'OBJECT_UPSTREAM_ERROR';
    fail(`读取失败：${message}`, code);
  }
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = toolText(result);
  if (!text) fail('上游未返回可解析内容', 'OBJECT_INVALID_RESPONSE');
  try {
    return JSON.parse(text);
  } catch {
    fail('上游返回了无法解析的文本', 'OBJECT_INVALID_RESPONSE');
  }
}

function arraysOf(data) {
  if (Array.isArray(data)) return [{ hint: '', rows: data }];
  if (!isObject(data)) return [];
  const found = [];
  for (const key of ['threads', 'conversations', 'items', 'results', 'rows']) {
    if (Array.isArray(data[key])) found.push({ hint: key, rows: data[key] });
  }
  return found;
}

function collectLists(data, depth = 0) {
  const direct = arraysOf(data);
  if (direct.length > 0 || depth > 2 || !isObject(data)) return direct;
  for (const key of ['data', 'inbox', 'result']) {
    if (data[key] !== undefined) return collectLists(data[key], depth + 1);
  }
  return [];
}

function idOf(row) {
  if (!isObject(row)) return null;
  for (const key of ['id', 'threadId', 'thread_id', 'conversationId', 'conversation_id', 'objectId', 'uuid']) {
    const value = row[key];
    if (typeof value === 'string' || typeof value === 'number') return String(value);
  }
  return null;
}

function kindOf(row, hint) {
  if (/^threads?$/i.test(hint)) return 'thread';
  if (/^conversations?$/i.test(hint)) return 'conversation';
  const declared = [row.kind, row.type, row.objectType, row.object_type]
    .filter((value) => typeof value === 'string')
    .join(' ')
    .toLowerCase();
  if (declared.includes('conversation')) return 'conversation';
  if (declared.includes('thread')) return 'thread';
  return Array.isArray(row.messages) || Array.isArray(row.participants) ? 'conversation' : 'thread';
}

function textOf(row) {
  for (const key of ['title', 'subject', 'snippet', 'preview', 'name', 'content', 'body']) {
    const value = row[key];
    if (typeof value === 'string' && value.trim()) return oneLine(value).slice(0, 240);
  }
  return '';
}

function versionOf(row) {
  for (const key of ['updatedAt', 'updated_at', 'modifiedAt', 'lastActivityAt', 'createdAt']) {
    const value = row[key];
    if (typeof value === 'string' && value) return value;
  }
  return undefined;
}

function dedupe(rows) {
  const seen = new Set();
  const unique = [];
  for (const row of rows) {
    const key = `${row.kind}:${row.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(row);
  }
  return unique;
}

function rowsOf(data) {
  const rows = [];
  for (const list of collectLists(data)) {
    for (const row of list.rows) {
      const id = idOf(row);
      if (id) rows.push({ kind: kindOf(row, list.hint), id, title: textOf(row), version: versionOf(row), raw: row });
    }
  }
  return dedupe(rows);
}

function refFor(kind, id) {
  return `${ADAPTER}@${kind}=${encodeURIComponent(id)}`;
}

function itemRef(row) {
  const item = { ref: refFor(row.kind, row.id), text: row.title || `${row.kind} ${row.id}` };
  if (row.version) item.version = row.version;
  return item;
}

async function fetchInbox(ctx) {
  const result = await ctx.mcp.call('fetchInbox', {});
  return rowsOf(payload(result));
}

function unwrap(data, field) {
  if (!isObject(data) || !isObject(data[field])) return data;
  const inner = data[field];
  const extraField = field === 'thread' ? 'comments' : 'messages';
  if (Array.isArray(data[extraField]) && inner[extraField] === undefined) {
    return { ...inner, [extraField]: data[extraField] };
  }
  return inner;
}

async function tryDetail(spec, id, ctx) {
  try {
    const result = await ctx.mcp.call(spec.tool, { [spec.arg]: id });
    return { ok: true, data: unwrap(payload(result), spec.field) };
  } catch (error) {
    if (error?.code === 'OBJECT_AUTH_REQUIRED') throw error;
    return { ok: false, error };
  }
}

function findRow(rows, kind, id) {
  const matching = rows.filter((row) => row.kind === kind);
  if (id === 'latest') return matching[0] || null;
  return matching.find((row) => row.id === id) || null;
}

function throwDetail(kind, error) {
  const code = error?.code === 'OBJECT_AUTH_REQUIRED' ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_NOT_FOUND';
  const label = kind === 'thread' ? '线程' : '会话';
  fail(`无法读取${label}：${oneLine(error?.message) || '记录不存在'}`, code);
}

async function resolveKind(kind, id, ctx) {
  const spec = DETAIL[kind];
  const rows = await fetchInbox(ctx);
  const row = findRow(rows, kind, id);
  if (!row && id === 'latest') fail('收件箱中没有该类记录', 'OBJECT_NOT_FOUND');
  const target = row ? row.id : id;
  const detail = await tryDetail(spec, target, ctx);
  if (detail.ok) return { type: kind, data: detail.data };
  if (row) return { type: kind, data: row.raw };
  throwDetail(kind, detail.error);
}

async function resolveInbox(ctx) {
  const rows = await fetchInbox(ctx);
  return { type: 'inbox', data: { items: rows.map(itemRef) } };
}

export async function resolve(address, _options, ctx) {
  const match = /^(inbox|thread|conversation)(?:=(.+))?$/.exec(String(address ?? ''));
  if (!match) fail('未知地址', 'OBJECT_INVALID_REF');
  const [, kind, encoded] = match;
  if (kind === 'inbox') {
    if (encoded !== undefined) fail('未知地址', 'OBJECT_INVALID_REF');
    return resolveInbox(ctx);
  }
  if (encoded === undefined) fail('缺少对象 ID', 'OBJECT_INVALID_REF');
  let id;
  try {
    id = decodeURIComponent(encoded);
  } catch {
    fail('对象 ID 编码无效', 'OBJECT_INVALID_REF');
  }
  if (!id) fail('缺少对象 ID', 'OBJECT_INVALID_REF');
  return resolveKind(kind, id, ctx);
}

function matches(row, terms) {
  const haystack = `${row.title} ${row.id} ${JSON.stringify(row.raw)}`.toLowerCase();
  for (const term of terms) {
    if (!haystack.includes(term)) return false;
  }
  return true;
}

function searchResult(row) {
  const label = row.kind === 'thread' ? '线程' : '会话';
  const title = row.title || `${label} ${row.id}`;
  return { ref: refFor(row.kind, row.id), text: oneLine(`${label}｜${title}`) };
}

async function runSearch(query, options, ctx) {
  const started = Date.now();
  try {
    const rows = await fetchInbox(ctx);
    const terms = oneLine(query).toLowerCase().split(' ').filter(Boolean);
    if (terms.length === 0) {
      return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message: '查询不能为空' } };
    }
    const rawLimit = options?.recallLimit;
    const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? rawLimit : 10;
    const results = rows.filter((row) => matches(row, terms)).slice(0, limit).map(searchResult);
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    const message = oneLine(error?.message) || '搜索失败';
    return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message } };
  }
}

export const engine = {
  id: 'gateway.search:todoist-comms-82891e51',
  group: 'gateway.search',
  name: 'todoist-comms-82891e51',
  displayName: 'Todoist Comms 收件箱',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['project update', 'invoice'],
    },
  ],
  runtime: {
    kind: 'search',
    search: runSearch,
  },
};
