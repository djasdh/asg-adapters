const ADAPTER_ID = 'hermoso-social-media-manager-0e606f99';
const PAGE_SIZE = 20;

const CHANNEL_KEYS = ['channels', 'accounts', 'items', 'data', 'results'];
const POST_KEYS = ['posts', 'items', 'data', 'results'];
const INBOX_KEYS = ['items', 'threads', 'messages', 'conversations', 'inbox', 'data', 'results'];

const NEXT_KEYS = [
  'nextCursor',
  'next_cursor',
  'nextPageToken',
  'next_page_token',
  'cursor',
  'pageToken',
];

const AUTH_RE = /auth|token|oauth|login|unauthor|forbidden|401|403/i;
const NOT_FOUND_RE = /not found|does not exist|no such|404|missing/i;
const INVALID_RESPONSE = 'UPSTREAM_INVALID_RESPONSE';

const isObj = (value) => !!value && typeof value === 'object' && !Array.isArray(value);

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function invalidRef() {
  return fail('OBJECT_INVALID_REF', '未知或不支持的 Hermoso 地址');
}

function ref(type, address) {
  return `${ADAPTER_ID}@${type}=${address}`;
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
}

function contentText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .map((block) => (typeof block?.text === 'string' ? block.text : ''))
    .join('\n')
    .trim();
}

function assertOk(result) {
  if (!result?.isError) return;
  const message = contentText(result) || '上游 MCP 返回错误';
  let code = 'UPSTREAM_ERROR';
  if (AUTH_RE.test(message)) code = 'OBJECT_AUTH_REQUIRED';
  else if (NOT_FOUND_RE.test(message)) code = 'OBJECT_NOT_FOUND';
  throw fail(code, message);
}

function unwrap(result) {
  assertOk(result);
  const structured = result?.structuredContent;
  if (isObj(structured)) return structured;
  const text = contentText(result);
  if (!text) throw fail(INVALID_RESPONSE, '上游未返回可解析内容');
  try {
    return JSON.parse(text);
  } catch {
    throw fail(INVALID_RESPONSE, '上游返回内容不是 JSON');
  }
}

function listFrom(payload, keys) {
  if (Array.isArray(payload)) return payload;
  if (!isObj(payload)) return null;
  for (const key of keys) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  if (isObj(payload.data)) return listFrom(payload.data, keys);
  return null;
}

function nextToken(payload) {
  if (!isObj(payload)) return null;
  for (const key of NEXT_KEYS) {
    const value = payload[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  if (isObj(payload.data)) return nextToken(payload.data);
  return null;
}

function decodeId(raw) {
  if (!raw) throw invalidRef();
  let value;
  try {
    value = decodeURIComponent(raw);
  } catch {
    throw invalidRef();
  }
  if (!value || value.length > 512) throw invalidRef();
  return value;
}

function tokenFrom(rest, prefix) {
  const raw = rest.slice(prefix.length);
  let token;
  try {
    token = decodeURIComponent(raw);
  } catch {
    throw invalidRef();
  }
  if (!token) throw invalidRef();
  return token;
}

function postIdOf(post) {
  return post?.id ?? post?.postId ?? post?.uuid ?? null;
}

function channelIdOf(channel) {
  return channel?.id ?? channel?.channelId ?? channel?.accountId ?? channel?.account_id ?? null;
}

function postText(post) {
  const raw = post?.title ?? post?.text ?? post?.caption ?? post?.content ?? post?.name ?? '';
  return oneLine(raw) || `帖子 ${postIdOf(post)}`;
}

function channelText(channel) {
  const platform = channel?.platform ?? channel?.provider ?? '';
  const name = channel?.name ?? channel?.title ?? channel?.handle ?? channel?.username ?? '';
  return oneLine([platform, name].filter(Boolean).join(' · ')) || `渠道 ${channelIdOf(channel)}`;
}

function postRow(post) {
  const id = postIdOf(post);
  if (id == null || id === '') return null;
  return {
    ref: ref('post', encodeURIComponent(String(id))),
    text: postText(post),
  };
}

function channelRow(channel) {
  const id = channelIdOf(channel);
  if (id == null || id === '') return null;
  return {
    ref: ref('channel', encodeURIComponent(String(id))),
    text: channelText(channel),
  };
}

function cursorLinks(payload, type, prefix) {
  const token = nextToken(payload);
  if (!token) return null;
  return {
    next: {
      ref: ref(type, `${prefix}${encodeURIComponent(token)}`),
      text: '下一页',
    },
  };
}

function postLinks(post) {
  const channelId = post?.channelId ?? post?.channel_id ?? post?.channel?.id ?? post?.accountId;
  if (channelId == null || channelId === '') return null;
  return {
    channel: {
      ref: ref('channel', encodeURIComponent(String(channelId))),
      text: '所属渠道',
    },
  };
}

function extractPost(payload, id) {
  if (isObj(payload?.post)) return payload.post;
  if (isObj(payload?.item)) return payload.item;
  if (Array.isArray(payload?.posts)) {
    const found = payload.posts.find((post) => String(postIdOf(post)) === String(id));
    if (found) return found;
    throw fail('OBJECT_NOT_FOUND', `未找到帖子 ${id}`);
  }
  if (isObj(payload) && postIdOf(payload) != null) return payload;
  throw fail('OBJECT_NOT_FOUND', `未找到帖子 ${id}`);
}

async function callList(ctx, source, args, keys) {
  const payload = unwrap(await ctx.mcp.call(source, args));
  const list = listFrom(payload, keys);
  if (!list) throw fail(INVALID_RESPONSE, '上游列表响应格式无法识别');
  return { payload, list };
}

async function readPostObject(raw, ctx) {
  const id = decodeId(raw);
  const payload = unwrap(await ctx.mcp.call('hermoso_social_get_post', { id }));
  const post = extractPost(payload, id);
  const links = postLinks(post);
  return { type: 'post', data: post, ...(links ? { links } : {}) };
}

async function readChannelObject(raw, ctx) {
  const id = decodeId(raw);
  const { list } = await callList(ctx, 'hermoso_social_list_channels', {}, CHANNEL_KEYS);
  const hit = list.find((channel) => String(channelIdOf(channel)) === id);
  if (!hit) throw fail('OBJECT_NOT_FOUND', `未找到渠道 ${id}`);
  return { type: 'channel', data: hit };
}

async function readChannelCollection(ctx) {
  const { list } = await callList(ctx, 'hermoso_social_list_channels', {}, CHANNEL_KEYS);
  const items = list.map(channelRow).filter(Boolean);
  return { type: 'collection', data: { items } };
}

async function readPostCollection(cursor, ctx) {
  const args = cursor ? { limit: PAGE_SIZE, cursor } : { limit: PAGE_SIZE };
  const { payload, list } = await callList(ctx, 'hermoso_social_list_posts', args, POST_KEYS);
  const items = list.map(postRow).filter(Boolean);
  const links = cursorLinks(payload, 'collection', 'posts:cursor=');
  return { type: 'collection', data: { items }, ...(links ? { links } : {}) };
}

async function readInboxPage(cursor, ctx) {
  const args = cursor ? { limit: PAGE_SIZE, cursor } : { limit: PAGE_SIZE };
  const { payload, list } = await callList(ctx, 'hermoso_social_list_inbox', args, INBOX_KEYS);
  const base = isObj(payload) ? payload : {};
  const links = cursorLinks(payload, 'inbox', 'cursor=');
  return {
    type: 'inbox',
    data: { ...base, items: list },
    ...(links ? { links } : {}),
  };
}

async function readCollection(rest, ctx) {
  if (rest === 'channels') return readChannelCollection(ctx);
  if (rest === 'posts') return readPostCollection(null, ctx);
  if (rest.startsWith('posts:cursor=')) {
    return readPostCollection(tokenFrom(rest, 'posts:cursor='), ctx);
  }
  throw invalidRef();
}

async function readInboxObject(rest, ctx) {
  if (rest === 'first') return readInboxPage(null, ctx);
  if (rest.startsWith('cursor=')) {
    return readInboxPage(tokenFrom(rest, 'cursor='), ctx);
  }
  throw invalidRef();
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw invalidRef();
  const split = address.indexOf('=');
  if (split <= 0) throw invalidRef();
  const type = address.slice(0, split);
  const rest = address.slice(split + 1);
  if (type === 'post') return readPostObject(rest, ctx);
  if (type === 'channel') return readChannelObject(rest, ctx);
  if (type === 'collection') return readCollection(rest, ctx);
  if (type === 'inbox') return readInboxObject(rest, ctx);
  throw invalidRef();
}
