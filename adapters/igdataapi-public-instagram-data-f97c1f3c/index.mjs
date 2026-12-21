const ADAPTER_ID = 'igdataapi-public-instagram-data-f97c1f3c';
const USER_RE = /^[A-Za-z0-9._]{1,30}$/;
const CODE_RE = /^[A-Za-z0-9_-]{1,64}$/;
const COMMENT_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const MAX_COMMENT_PAGES = 12;
const VIDEO_WORDS = ['video', 'reel', 'clip'];
const POST_KEYS = ['shortcode', 'code', 'id', 'pk'];
const POST_ALIASES = ['post', 'media', 'reel', 'short_video', 'shortVideo', 'item'];
const LIST_KEYS = ['comments', 'items', 'results', 'data'];

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function invalidRef(message = '地址格式不合法') {
  fail('OBJECT_INVALID_REF', message);
}

function parseProfile(value) {
  if (!USER_RE.test(value)) invalidRef(`用户名不合法：${value}`);
  return { type: 'profile', username: value };
}

function parseMediaRef(type, value) {
  if (!CODE_RE.test(value)) invalidRef(`shortcode 不合法：${value}`);
  return { type, shortcode: value };
}

function parseComment(value) {
  const parts = value.split('/');
  if (parts.length !== 2) invalidRef('评论地址应为 comment=<shortcode>/<comment_id>');
  const [shortcode, commentId] = parts;
  if (!CODE_RE.test(shortcode) || !COMMENT_ID_RE.test(commentId)) {
    invalidRef('评论地址中的 shortcode 或 comment_id 不合法');
  }
  return { type: 'comment', shortcode, commentId };
}

function parseAddress(address) {
  if (typeof address !== 'string') invalidRef();
  const eq = address.indexOf('=');
  if (eq < 1) invalidRef(`地址格式应为 type=value：${address}`);
  const type = address.slice(0, eq);
  const value = address.slice(eq + 1);
  if (type === 'profile') return parseProfile(value);
  if (type === 'post' || type === 'short-video') return parseMediaRef(type, value);
  if (type === 'comment') return parseComment(value);
  invalidRef(`未知对象类型：${type}`);
}

function isEnvelope(value) {
  if (!isObject(value) || !('data' in value)) return false;
  const keys = ['credits_charged', 'balance_remaining', 'request_id', 'next_cursor'];
  if (keys.some(key => key in value)) return true;
  return Object.keys(value).length <= 2;
}

function unwrap(body) {
  let value = body;
  for (let i = 0; i < 3; i++) {
    if (!isEnvelope(value)) break;
    value = value.data;
  }
  return value;
}

function pickRecord(body, aliases, identityKeys) {
  const value = unwrap(body);
  if (!isObject(value)) return value;
  if (identityKeys.some(key => value[key] != null)) return value;
  const alias = aliases.find(key => isObject(value[key]));
  return alias ? value[alias] : value;
}

function firstString(record, keys) {
  if (!isObject(record)) return null;
  for (const key of keys) {
    if (typeof record[key] === 'string' && record[key]) return record[key];
  }
  return null;
}

function validateProfile(record, username) {
  if (!isObject(record)) fail('UPSTREAM_INVALID', '上游返回的资料不是对象');
  const got = firstString(record, ['username', 'user_name', 'handle']);
  if (!got || got.toLowerCase() !== username.toLowerCase()) {
    fail('UPSTREAM_INVALID', `返回资料与请求用户名 ${username} 不一致`);
  }
  return record;
}

function validatePost(record, shortcode) {
  if (!isObject(record)) fail('UPSTREAM_INVALID', '上游返回的帖子不是对象');
  const matched = POST_KEYS.some(key => record[key] != null && String(record[key]) === shortcode);
  if (!matched) fail('UPSTREAM_INVALID', `返回帖子与请求 shortcode ${shortcode} 不一致`);
  return record;
}

function hasVideoMedia(record) {
  const keys = ['video_url', 'videoUrl', 'video_versions', 'videoVersions'];
  return keys.some(key => {
    const value = record[key];
    if (value == null || value === '') return false;
    return !(Array.isArray(value) && value.length === 0);
  });
}

function isVideoValue(value) {
  if (value == null) return false;
  if (typeof value === 'number') return value === 2;
  const text = String(value).toLowerCase();
  if (text === '2') return true;
  return VIDEO_WORDS.some(word => text.includes(word));
}

function looksLikeVideo(record) {
  if (record.is_video === true || record.is_video === 'true') return true;
  if (hasVideoMedia(record)) return true;
  const keys = ['media_type', 'type', 'product_type', '__typename', 'kind', 'format'];
  return keys.some(key => isVideoValue(record[key]));
}

function profileLink(record) {
  const candidates = [
    record.username,
    record.owner?.username,
    record.user?.username,
    record.author?.username,
    record.account?.username
  ];
  const username = candidates.find(value => typeof value === 'string' && USER_RE.test(value));
  if (!username) return null;
  return { ref: `${ADAPTER_ID}@profile=${username}`, text: `@${username}` };
}

function usableCursor(value) {
  return (typeof value === 'string' && value !== '') || typeof value === 'number' ? value : null;
}

function cursorOf(value) {
  if (!isObject(value)) return null;
  const direct = usableCursor(value.next_cursor) ?? usableCursor(value.nextCursor);
  if (direct !== null) return direct;
  const nested = isObject(value.pagination) ? value.pagination : value.meta;
  if (!isObject(nested)) return null;
  return usableCursor(nested.next_cursor) ?? usableCursor(nested.nextCursor);
}

function firstArray(value, keys) {
  if (!isObject(value)) return null;
  for (const key of keys) {
    if (Array.isArray(value[key])) return value[key];
  }
  return null;
}

function commentItems(root) {
  if (Array.isArray(root)) return root;
  const direct = firstArray(root, LIST_KEYS);
  if (direct) return direct;
  if (!isObject(root)) return null;
  for (const key of LIST_KEYS) {
    const nested = firstArray(root[key], LIST_KEYS);
    if (nested) return nested;
  }
  return null;
}

function commentPage(body) {
  const outerCursor = cursorOf(body);
  const root = unwrap(body);
  const items = commentItems(root);
  if (!items) fail('UPSTREAM_INVALID', '评论响应中缺少评论列表');
  const next = outerCursor ?? cursorOf(root);
  return { items, next };
}

function matchesComment(item, id) {
  if (!isObject(item)) return false;
  const keys = ['id', 'pk', 'comment_id', 'commentId'];
  return keys.some(key => item[key] != null && String(item[key]) === id);
}

function classifyError(message) {
  const text = String(message ?? '');
  if (/401|403|unauthori[sz]ed|forbidden|api.?key|oauth/i.test(text)) return 'OBJECT_AUTH_REQUIRED';
  if (/credit|quota|insufficient/i.test(text)) return 'OBJECT_QUOTA_EXCEEDED';
  if (/404|not.?found|does not exist|no such|unknown (?:user|username|post|shortcode)/i.test(text)) {
    return 'OBJECT_NOT_FOUND';
  }
  return 'UPSTREAM_ERROR';
}

function errorMessage(error) {
  const message = error && typeof error.message === 'string' ? error.message : String(error);
  return message.slice(0, 300);
}

function errorText(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  const block = blocks.find(item => item?.type === 'text' && typeof item.text === 'string');
  if (block) return block.text.slice(0, 300);
  const error = result?.error;
  if (typeof error === 'string') return error.slice(0, 300);
  if (error && typeof error.message === 'string') return error.message.slice(0, 300);
  return '未知错误';
}

function parseContent(result) {
  if (result.structuredContent != null) return result.structuredContent;
  const blocks = Array.isArray(result.content) ? result.content : [];
  const block = blocks.find(item => item?.type === 'text' && typeof item.text === 'string');
  if (!block) fail('UPSTREAM_INVALID', '上游未返回可解析的 JSON 内容');
  try {
    return JSON.parse(block.text);
  } catch {
    fail('UPSTREAM_INVALID', '上游文本内容不是合法 JSON');
  }
}

async function callTool(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    const message = errorMessage(error);
    fail(classifyError(message), `调用 ${tool} 失败：${message}`);
  }
  if (!result || result.isError) {
    const message = errorText(result);
    fail(classifyError(message), `上游 ${tool} 返回错误：${message}`);
  }
  return parseContent(result);
}

async function resolveProfile(ref, ctx) {
  const body = await callTool(ctx, 'igdataapi_get_user', { username: ref.username });
  const record = pickRecord(body, ['user', 'profile'], ['username', 'user_name', 'handle']);
  validateProfile(record, ref.username);
  return { type: 'profile', data: record };
}

async function resolveMedia(ref, ctx, wantVideo) {
  const body = await callTool(ctx, 'igdataapi_get_post', { shortcode: ref.shortcode });
  const record = pickRecord(body, POST_ALIASES, POST_KEYS);
  validatePost(record, ref.shortcode);
  const video = looksLikeVideo(record);
  if (video !== wantVideo) {
    const message = video ? '该内容是短视频，请改用 short-video=<shortcode>' : '该内容不是短视频';
    fail('OBJECT_TYPE_MISMATCH', message);
  }
  const out = { type: ref.type, data: record };
  const profile = profileLink(record);
  if (profile) out.links = { profile };
  return out;
}

function pageArgs(shortcode, cursor) {
  return cursor ? { shortcode, cursor } : { shortcode };
}

function commentResult(record) {
  const out = { type: 'comment', data: record };
  const profile = profileLink(record);
  if (profile) out.links = { profile };
  return out;
}

async function resolveComment(ref, ctx) {
  let cursor = null;
  for (let page = 0; page < MAX_COMMENT_PAGES; page++) {
    const body = await callTool(ctx, 'igdataapi_get_post_comments', pageArgs(ref.shortcode, cursor));
    const { items, next } = commentPage(body);
    const record = items.find(item => matchesComment(item, ref.commentId));
    if (record) return commentResult(record);
    if (!next) fail('OBJECT_NOT_FOUND', `未在该帖评论中找到 ${ref.commentId}`);
    cursor = next;
  }
  fail('OBJECT_SCAN_LIMIT', `已读取 ${MAX_COMMENT_PAGES} 页仍未找到评论 ${ref.commentId}，为避免继续消耗额度已停止`);
}

export async function resolve(address, _options, ctx) {
  const ref = parseAddress(address);
  if (ref.type === 'profile') return resolveProfile(ref, ctx);
  if (ref.type === 'post') return resolveMedia(ref, ctx, false);
  if (ref.type === 'short-video') return resolveMedia(ref, ctx, true);
  return resolveComment(ref, ctx);
}
