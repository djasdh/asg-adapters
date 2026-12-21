const ADAPTER_ID = 'dearkarl-2a5ca4ad';
const SOURCES = {
  address: 'dearkarl_2a5ca4ad_address',
  email: 'dearkarl_2a5ca4ad_email',
  file: 'dearkarl_2a5ca4ad_file',
};
const REFS = {
  address: `${ADAPTER_ID}@address=me`,
  collection: `${ADAPTER_ID}@collection=inbox`,
};
const LIST_KEYS = ['emails', 'messages', 'files', 'items', 'results', 'data'];
const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;

function makeError(code, message) {
  return Object.assign(new Error(message), { code });
}

function invalidAddress() {
  return makeError('OBJECT_INVALID_REF', '未知或无效的 dearkarl 地址');
}

function upstreamFailure(message) {
  const text = String(message || '未知错误').slice(0, 200);
  if (/unauthori[sz]ed|forbidden|not authenticated|invalid token|invalid_token|oauth|access token|sign[ -]?in|login required|\b401\b|\b403\b/i.test(text)) {
    return makeError('OBJECT_AUTH_REQUIRED', `dearkarl 授权无效或已过期：${text}`);
  }
  if (/not[ _-]?found|no such|does not exist|\b404\b/i.test(text)) {
    return makeError('OBJECT_NOT_FOUND', `dearkarl 中未找到对象：${text}`);
  }
  return makeError('OBJECT_UPSTREAM_ERROR', `dearkarl 读取失败：${text}`);
}

function textOf(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  return blocks
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n');
}

function payload(result) {
  if (result?.isError) {
    throw upstreamFailure(textOf(result) || 'MCP 工具返回错误');
  }
  const structured = result?.structuredContent;
  if (structured !== undefined && structured !== null) return structured;
  const text = textOf(result);
  if (!text) throw makeError('OBJECT_UPSTREAM_ERROR', 'dearkarl 返回了空响应');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function invoke(ctx, source, args) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    throw upstreamFailure(error?.message || String(error));
  }
  return payload(result);
}

function emailIn(value) {
  if (typeof value === 'string') {
    const match = EMAIL_PATTERN.exec(value);
    return match ? match[0] : null;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = emailIn(item);
      if (found) return found;
    }
    return null;
  }
  if (value && typeof value === 'object') {
    const preferred = [
      'email',
      'address',
      'forwardingAddress',
      'forwarding_address',
      'secretAddress',
      'secret_address',
      'value',
      'text',
    ];
    const candidates = [...preferred.map((key) => value[key]), ...Object.values(value)];
    for (const item of candidates) {
      const found = emailIn(item);
      if (found) return found;
    }
  }
  return null;
}

function stringValue(value) {
  if (typeof value === 'string') {
    const text = value.trim();
    return text || null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

function pickString(value, keys) {
  if (!value || typeof value !== 'object') return null;
  for (const key of keys) {
    const found = stringValue(value[key]);
    if (found) return found;
  }
  return null;
}

function arrayAt(value, key) {
  if (!value || typeof value !== 'object') return null;
  const candidate = value[key];
  if (Array.isArray(candidate)) return candidate;
  if (candidate && typeof candidate === 'object' && Array.isArray(candidate.items)) {
    return candidate.items;
  }
  return null;
}

function findList(data) {
  if (Array.isArray(data)) return { items: data, meta: {} };
  for (const key of LIST_KEYS) {
    const value = data?.[key];
    if (Array.isArray(value)) return { items: value, meta: data };
    const nested = arrayAt(value, 'items');
    if (nested) return { items: nested, meta: value };
  }
  throw makeError('OBJECT_UPSTREAM_ERROR', '无法从 dearkarl 响应中识别邮件列表');
}

function itemId(item) {
  if (typeof item === 'string' && item.trim()) return item.trim();
  const id = pickString(item, ['id', 'filename', 'fileName', 'name', 'path', 'key', 'slug']);
  if (!id) throw makeError('OBJECT_UPSTREAM_ERROR', 'dearkarl 邮件条目缺少可寻址标识');
  return id;
}

function itemSummary(item, id) {
  const subject = pickString(item, ['subject', 'title', 'name', 'filename', 'fileName']) || id;
  const from = pickString(item, ['from', 'sender', 'fromEmail', 'from_email']);
  const date = pickString(item, ['date', 'receivedAt', 'received_at', 'createdAt', 'created_at']);
  const parts = [subject];
  if (from) parts.push(`发件人 ${from}`);
  if (date) parts.push(date);
  return parts.join(' · ').replace(/\s+/g, ' ');
}

function fileRef(id) {
  return `${ADAPTER_ID}@file=${encodeURIComponent(id)}`;
}

function recordFor(item) {
  const id = itemId(item);
  return { ref: fileRef(id), text: itemSummary(item, id) };
}

function cursorRef(meta, keys) {
  const cursor = pickString(meta, keys);
  return cursor ? `${REFS.collection}?cursor=${encodeURIComponent(cursor)}` : null;
}

function blockText(content) {
  if (!Array.isArray(content)) return '';
  return content
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n');
}

function markdownOf(data) {
  if (typeof data === 'string') return data;
  const block = blockText(data?.content);
  if (block) return block;
  const direct = pickString(data, ['markdown', 'body', 'text', 'content', 'value']);
  if (direct) return direct;
  const nested = data?.email;
  return nested && typeof nested === 'object' ? markdownOf(nested) : null;
}

function decodePart(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw invalidAddress();
  }
}

function parseCollectionCursor(address) {
  const match = /^collection=inbox(?:\?cursor=(.*))?$/.exec(address);
  if (!match) throw invalidAddress();
  return match[1] === undefined ? null : decodePart(match[1]);
}

async function resolveAddress(ctx) {
  const data = await invoke(ctx, SOURCES.address, {});
  const email = emailIn(data);
  if (!email) throw makeError('OBJECT_UPSTREAM_ERROR', 'dearkarl 响应中没有可用的转发地址');
  return {
    type: 'address',
    data: { email },
    links: { mailbox: { ref: REFS.collection, text: '查看已转发的邮件' } },
  };
}

async function resolveCollection(address, ctx) {
  const cursor = parseCollectionCursor(address);
  const data = await invoke(ctx, SOURCES.email, cursor ? { cursor } : {});
  const { items, meta } = findList(data);
  const links = {};
  const next = cursorRef(meta, ['nextCursor', 'next_cursor', 'next']);
  if (next) links.next = { ref: next, text: '下一页' };
  const prev = cursorRef(meta, ['prevCursor', 'prev_cursor', 'previousCursor', 'previous_cursor', 'prev']);
  if (prev) links.prev = { ref: prev, text: '上一页' };
  return {
    type: 'collection',
    data: { items: items.map(recordFor) },
    links,
  };
}

async function resolveFile(address, ctx) {
  const id = decodePart(address.slice(5));
  if (!id) throw invalidAddress();
  const data = await invoke(ctx, SOURCES.file, { id });
  const markdown = markdownOf(data);
  if (!markdown) throw makeError('OBJECT_UPSTREAM_ERROR', 'dearkarl 响应中没有邮件正文');
  const title = pickString(data, ['subject', 'title', 'name', 'filename', 'fileName']) || id;
  return {
    type: 'file',
    data: { id, title, markdown },
    links: { mailbox: { ref: REFS.collection, text: '返回邮件列表' } },
  };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw invalidAddress();
  if (address === 'address=me') return resolveAddress(ctx);
  if (address.startsWith('collection=inbox')) return resolveCollection(address, ctx);
  if (address.startsWith('file=')) return resolveFile(address, ctx);
  throw invalidAddress();
}
