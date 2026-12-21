const ADAPTER = 'actionaly-3613d1d3';

const PENDING_ARGS = {
  page_size: 50,
  scope: 'all',
  sort: 'dueDate_asc',
  summary: false,
  fields: [
    'title',
    'type',
    'status',
    'dueDate',
    'updatedDate',
    'displayName',
    'concernedEntityId',
    'targetId',
    'activityId'
  ]
};

const PAGES = {
  contact: 'page',
  form: 'pending',
  notification: 'page',
  review: 'history'
};

const SPECS = {
  contact: { tool: 'app_user_list_contacts', args: cursorOnly },
  form: { tool: 'app_user_list_pending_activities', args: pendingArgs },
  notification: { tool: 'app_user_list_notifications', args: cursorOnly },
  review: { tool: 'app_user_list_activity_history', args: cursorOnly }
};

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function cursorOnly(cursor) {
  return cursor ? { cursor } : {};
}

function pendingArgs(cursor) {
  const args = { ...PENDING_ARGS };
  if (cursor) args.cursor = cursor;
  return args;
}

function textOf(raw) {
  if (!Array.isArray(raw?.content)) return '';
  return raw.content
    .filter((part) => typeof part?.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function upstreamError(message) {
  const text = String(message || '');
  if (/unauthor|authenticat|sign[ -]?in|\b401\b|not logged/i.test(text)) {
    return fail('OBJECT_AUTH_REQUIRED', '需要登录 Actionaly 或当前凭据无效');
  }
  return fail('OBJECT_UPSTREAM_ERROR', text || 'Actionaly 读取失败');
}

function parsePayload(raw) {
  if (raw?.structuredContent && typeof raw.structuredContent === 'object') {
    return raw.structuredContent;
  }
  const text = textOf(raw);
  if (!text) throw upstreamError('上游未返回内容');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function readTool(ctx, tool, args) {
  let raw;
  try {
    raw = await ctx.mcp.call(tool, args);
  } catch (error) {
    throw upstreamError(error?.message);
  }
  if (raw?.isError) throw upstreamError(textOf(raw));
  return parsePayload(raw);
}

function parseAddress(address) {
  const match = /^([a-z]+)=([^&]+)(?:&(.*))?$/.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '未知的 Actionaly 地址');
  const type = match[1];
  const page = match[2];
  if (!PAGES[type] || PAGES[type] !== page) {
    throw fail('OBJECT_INVALID_REF', '未知的 Actionaly 地址');
  }
  const query = new URLSearchParams(match[3] || '');
  const cursor = query.get('cursor') || undefined;
  return { type, cursor };
}

function buildRef(type, cursor) {
  const base = `${ADAPTER}@${type}=${PAGES[type]}`;
  if (!cursor) return base;
  return `${base}&cursor=${encodeURIComponent(String(cursor))}`;
}

function pickItems(obj) {
  for (const key of ['items', 'records', 'results', 'rows', 'data']) {
    if (Array.isArray(obj[key])) return obj[key];
  }
  return null;
}

function pickNext(obj) {
  const value = obj.next_cursor ?? obj.nextCursor ?? obj.next_page_cursor ?? obj.cursor;
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'object') return null;
  return String(value);
}

function extractPage(payload) {
  if (Array.isArray(payload)) return { items: payload, next: null };
  if (!payload || typeof payload !== 'object') {
    throw upstreamError('上游响应格式无法识别');
  }
  const nested = payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data);
  const container = nested ? payload.data : payload;
  const items = pickItems(container);
  if (!items) throw upstreamError('上游响应缺少数据列表');
  return { items, next: pickNext(container) };
}

export async function resolve(address, { signal, version }, ctx) {
  const { type, cursor } = parseAddress(address);
  const spec = SPECS[type];
  const payload = await readTool(ctx, spec.tool, spec.args(cursor));
  const page = extractPage(payload);
  const data = { items: page.items, count: page.items.length };
  if (page.next) data.next_cursor = page.next;
  const result = { type, data };
  if (page.next) {
    result.links = { next: { ref: buildRef(type, page.next), text: '下一页' } };
  }
  return result;
}
