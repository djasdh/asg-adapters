const ADAPTER_ID = 'milk-minutes-baby-feeding-log-stash-2d96c065';
const ADDRESS_RE = /^(children|child|feed|daily)=([^&#]+)$/;
const AUTH_RE = /oauth|unauthor|forbidden|401|403|auth/i;

const CHILD_READERS = {
  feed: (childRef, ctx) =>
    readChildData('feed', 'milk_minutes_get_last_feed', childRef, ctx),
  daily: (childRef, ctx) =>
    readChildData('daily', 'milk_minutes_get_daily_summary', childRef, ctx)
};

function adapterError(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function invalidRef() {
  return adapterError('地址格式无效', 'OBJECT_INVALID_REF');
}

function makeRef(type, childRef) {
  return `${ADAPTER_ID}@${type}=${encodeURIComponent(childRef)}`;
}

function contentText(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  return parts
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function parsePayload(result) {
  if (result?.isError) {
    const message = contentText(result) || '上游工具返回错误';
    if (AUTH_RE.test(message)) {
      throw adapterError('需要有效的 Milk & Minutes OAuth 授权', 'OBJECT_AUTH_REQUIRED');
    }
    throw adapterError(`上游读取失败：${message}`, 'OBJECT_UPSTREAM_ERROR');
  }
  if (result?.structuredContent !== undefined && result?.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = contentText(result).trim();
  if (!text) throw adapterError('上游未返回可解析内容', 'OBJECT_UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    throw adapterError('上游文本内容不是 JSON', 'OBJECT_UPSTREAM_ERROR');
  }
}

async function callTool(ctx, name, args) {
  try {
    return await ctx.mcp.call(name, args);
  } catch (error) {
    if (error?.code && String(error.code).startsWith('OBJECT_')) throw error;
    const message = error instanceof Error ? error.message : String(error);
    if (AUTH_RE.test(message)) {
      throw adapterError('需要有效的 Milk & Minutes OAuth 授权', 'OBJECT_AUTH_REQUIRED');
    }
    throw adapterError(`上游调用失败：${message}`, 'OBJECT_UPSTREAM_ERROR');
  }
}

function pickChildList(payload) {
  const candidates = [
    payload,
    payload?.children,
    payload?.items,
    payload?.results,
    payload?.data,
    payload?.data?.items
  ];
  const list = candidates.find(Array.isArray);
  if (!list) throw adapterError('上游儿童列表格式无法识别', 'OBJECT_UPSTREAM_ERROR');
  const valid = list.every(
    (item) =>
      item &&
      typeof item === 'object' &&
      typeof item.childRef === 'string' &&
      item.childRef.length > 0
  );
  if (!valid) throw adapterError('上游儿童记录缺少 childRef', 'OBJECT_UPSTREAM_ERROR');
  return list;
}

async function loadChildren(ctx) {
  const result = await callTool(ctx, 'milk_minutes_list_children', {});
  return pickChildList(parsePayload(result));
}

function displayLabel(row) {
  const label = row.label ?? row.name ?? row.firstName ?? row.displayName;
  return typeof label === 'string' && label.length > 0 ? label : row.childRef;
}

function decodeChildRef(raw) {
  let value;
  try {
    value = decodeURIComponent(raw);
  } catch {
    throw invalidRef();
  }
  if (!value) throw invalidRef();
  return value;
}

async function readChildren(raw, ctx) {
  if (raw !== 'all') throw invalidRef();
  const rows = await loadChildren(ctx);
  const items = rows.map((row) => ({
    ref: makeRef('child', row.childRef),
    text: displayLabel(row)
  }));
  return { type: 'children', data: { items } };
}

async function readChild(childRef, ctx) {
  const rows = await loadChildren(ctx);
  const row = rows.find((item) => item.childRef === childRef);
  if (!row) throw adapterError('未找到指定儿童', 'OBJECT_NOT_FOUND');
  return {
    type: 'child',
    data: row,
    links: {
      feed: { ref: makeRef('feed', childRef) },
      daily: { ref: makeRef('daily', childRef) }
    }
  };
}

async function readChildData(type, toolName, childRef, ctx) {
  const result = await callTool(ctx, toolName, { childRef });
  const data = parsePayload(result);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw adapterError('上游返回的对象格式无效', 'OBJECT_UPSTREAM_ERROR');
  }
  return {
    type,
    data,
    links: {
      child: { ref: makeRef('child', childRef) }
    }
  };
}

export async function resolve(address, _options, ctx) {
  const match = ADDRESS_RE.exec(address);
  if (!match) throw invalidRef();
  const [, type, raw] = match;
  if (type === 'children') return readChildren(raw, ctx);
  const childRef = decodeChildRef(raw);
  if (type === 'child') return readChild(childRef, ctx);
  const reader = CHILD_READERS[type];
  if (!reader) throw invalidRef();
  return reader(childRef, ctx);
}
