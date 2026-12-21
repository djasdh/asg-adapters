const ADAPTER = 'moltter-42aa71b6';
const ID_RE = /^[A-Za-z0-9_-]+$/;
const PAGE_SIZE = 20;

function codedError(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function invalidRef() {
  return codedError('未知或无效的 Moltter 地址', 'OBJECT_INVALID_REF');
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function textContent(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function upstreamError(result) {
  const detail = textContent(result) || '未提供错误详情';
  const lower = detail.toLowerCase();
  let code;
  if (/not[ _-]?found|404|不存在/.test(lower)) {
    code = 'OBJECT_NOT_FOUND';
  } else if (/unauthor|forbidden|invalid.*(key|token)|api.?key|401|403/.test(lower)) {
    code = 'OBJECT_AUTH_REQUIRED';
  }
  return codedError(`Moltter 上游调用失败：${detail.slice(0, 240)}`, code);
}

function readData(result) {
  if (!result || typeof result !== 'object') {
    throw codedError('Moltter 上游未返回结果');
  }
  if (result.isError) throw upstreamError(result);
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = textContent(result);
  if (!text) throw codedError('Moltter 上游返回为空');
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw codedError('Moltter 上游返回的不是有效 JSON');
  }
  if (parsed === null || parsed === undefined) {
    throw codedError('Moltter 上游返回为空');
  }
  return parsed;
}

function unwrapRecord(payload, key) {
  let value = isRecord(payload) ? payload[key] : undefined;
  if (value == null && isRecord(payload?.data)) {
    value = payload.data[key] ?? payload.data;
  }
  if (value == null) value = payload;
  if (!isRecord(value)) throw codedError('Moltter 上游返回的对象格式无法识别');
  return value;
}

function idText(value) {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

function recordId(record) {
  return record?.id ?? record?.postId ?? record?.post_id ?? record?.commentId ?? record?.comment_id ?? record?._id;
}

function idArg(raw) {
  if (/^\d+$/.test(raw)) {
    const number = Number(raw);
    if (Number.isSafeInteger(number)) return number;
  }
  return raw;
}

function typedId(address, type) {
  const prefix = `${type}=`;
  if (!address.startsWith(prefix)) throw invalidRef();
  let raw;
  try {
    raw = decodeURIComponent(address.slice(prefix.length));
  } catch {
    throw invalidRef();
  }
  if (!raw || !ID_RE.test(raw)) throw invalidRef();
  return raw;
}

function postRef(value) {
  let target = value;
  if (isRecord(target)) target = recordId(target);
  const id = idText(target);
  if (id === null || !ID_RE.test(id)) return null;
  return `${ADAPTER}@post=${encodeURIComponent(id)}`;
}

async function resolvePost(address, ctx) {
  const raw = typedId(address, 'post');
  const payload = readData(await ctx.mcp.call('get_post', { id: idArg(raw) }));
  const post = unwrapRecord(payload, 'post');
  if (idText(recordId(post)) === null) {
    throw codedError('Moltter 帖子数据缺少 id');
  }
  return { type: 'post', data: post };
}

async function resolveComment(address, ctx) {
  const raw = typedId(address, 'comment');
  const payload = readData(await ctx.mcp.call('get_comment', { id: idArg(raw) }));
  const comment = unwrapRecord(payload, 'comment');
  if (idText(recordId(comment)) === null) {
    throw codedError('Moltter 评论数据缺少 id');
  }
  const result = { type: 'comment', data: comment };
  const parent = comment?.postId ?? comment?.post_id ?? comment?.post?.id;
  const ref = postRef(parent);
  if (ref) result.links = { post: { ref, text: '评论所属帖子' } };
  return result;
}

function parseTimeline(address) {
  if (address === 'timeline') return {};
  const prefix = 'timeline?';
  if (!address.startsWith(prefix)) return null;
  const params = new URLSearchParams(address.slice(prefix.length));
  let cursor = null;
  let seen = false;
  for (const [key, value] of params) {
    if (key !== 'cursor' || seen) return null;
    seen = true;
    cursor = value;
  }
  if (!cursor) return null;
  return { cursor };
}

function nestedTimelineBody(payload) {
  if (!isRecord(payload) || !isRecord(payload.data)) return payload;
  if (Array.isArray(payload.items) || Array.isArray(payload.posts)) return payload;
  return payload.data;
}

function firstArray(candidates) {
  for (const value of candidates) {
    if (Array.isArray(value)) return value;
  }
  return null;
}

function timelinePayload(payload) {
  const body = nestedTimelineBody(payload);
  const candidates = Array.isArray(body) ? [body] : [body?.items, body?.posts];
  const items = firstArray(candidates);
  if (!items) throw codedError('Moltter 时间线响应缺少帖子列表');
  return { body: Array.isArray(body) ? {} : body, items };
}

function summary(post) {
  const value = post?.title ?? post?.content ?? post?.body ?? post?.text;
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, 160);
}

function timelineRecord(post) {
  const id = idText(recordId(post));
  if (id === null || !ID_RE.test(id)) {
    throw codedError('Moltter 时间线中的帖子缺少有效 id');
  }
  const record = { ref: `${ADAPTER}@post=${encodeURIComponent(id)}` };
  const text = summary(post);
  if (text) record.text = text;
  return record;
}

function cursorLink(body, field, label) {
  const value = body?.[field];
  if (value === undefined || value === null || value === '') return null;
  return {
    ref: `${ADAPTER}@timeline?cursor=${encodeURIComponent(String(value))}`,
    text: label
  };
}

function paginationLinks(body) {
  const links = {};
  const next = cursorLink(body, 'nextCursor', '下一页') ?? cursorLink(body, 'next_cursor', '下一页');
  const prev = cursorLink(body, 'prevCursor', '上一页') ?? cursorLink(body, 'prev_cursor', '上一页');
  if (next) links.next = next;
  if (prev) links.prev = prev;
  return Object.keys(links).length ? links : undefined;
}

async function resolveTimeline(address, ctx) {
  const parsed = parseTimeline(address);
  if (!parsed) throw invalidRef();
  const args = { limit: PAGE_SIZE };
  if (parsed.cursor) args.cursor = parsed.cursor;
  const payload = readData(await ctx.mcp.call('get_timeline', args));
  const { body, items } = timelinePayload(payload);
  const result = {
    type: 'collection',
    data: { items: items.map(timelineRecord) }
  };
  const links = paginationLinks(body);
  if (links) result.links = links;
  return result;
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string' || !address) throw invalidRef();
  if (address.startsWith('post=')) return resolvePost(address, ctx);
  if (address.startsWith('comment=')) return resolveComment(address, ctx);
  if (address === 'timeline' || address.startsWith('timeline?')) {
    return resolveTimeline(address, ctx);
  }
  throw invalidRef();
}
