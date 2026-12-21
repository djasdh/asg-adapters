const ADAPTER_ID = 'taplio-for-linkedin-570ac9ec';
const REF_PREFIX = `${ADAPTER_ID}@`;
const ENGINE_NAME = ADAPTER_ID;
const ENGINE_ID = `gateway.search:${ENGINE_NAME}`;

const POST_ALLOWED = ['status', 'from', 'to', 'limit', 'cursor', '_back'];
const COMMENT_ALLOWED = ['limit', 'cursor', '_back'];
const POST_MARKERS = ['id', 'urn', 'post_urn', 'linkedin_urn', 'content', 'text', 'status', 'state'];
const COMMENT_MARKERS = ['id', 'urn', 'comment_urn', 'content', 'text', 'status', 'state'];
const REACTION_MARKERS = [
  'status', 'state', 'id', 'like_id', 'scheduled_for', 'failure_reason',
  'post_urn', 'comment_urn'
];
const CURSOR_WRAPPERS = ['pagination', 'page_info', 'paging', 'meta'];

function adapterError(message, code) {
  return Object.assign(new Error(message), { code });
}

function schemaError(message) {
  return adapterError(message, 'UPSTREAM_RESPONSE_INVALID');
}

function invalidRef(message) {
  return adapterError(message, 'OBJECT_INVALID_REF');
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function own(object, key) {
  return object && Object.prototype.hasOwnProperty.call(object, key)
    ? object[key]
    : undefined;
}

function scalarString(value) {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function isSafeId(value) {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= 4096
    && !/[\u0000-\u001f\u007f\s]/.test(value);
}

function firstString(object, keys) {
  if (!isRecord(object)) return '';
  for (const key of keys) {
    const text = scalarString(own(object, key)).trim();
    if (text) return text;
  }
  return '';
}

function firstValue(object, keys) {
  if (!isRecord(object)) return undefined;
  for (const key of keys) {
    const value = own(object, key);
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function oneLine(value, max = 320) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1))}…`;
}

function makeRef(address) {
  return `${REF_PREFIX}${address}`;
}

function localAddress(address) {
  return address.startsWith(REF_PREFIX)
    ? address.slice(REF_PREFIX.length)
    : address;
}

function contentText(result) {
  const content = result && Array.isArray(result.content) ? result.content : [];
  return content
    .filter((item) => item && item.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n')
    .trim();
}

function parseResult(result) {
  const structured = result.structuredContent;
  if (structured !== undefined && structured !== null) {
    if (!isRecord(structured) || Object.keys(structured).length > 0) {
      return structured;
    }
  }
  const text = contentText(result);
  if (!text) throw schemaError('上游返回为空');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function errorText(result) {
  const text = contentText(result);
  if (text) return text;
  const structured = result.structuredContent;
  if (structured && typeof structured === 'object') return JSON.stringify(structured);
  return '上游工具返回错误';
}

function classify(message) {
  const text = String(message || '').toLowerCase();
  if (/post_not_found|comment_not_found|like_not_found|not_found|\b404\b|not found/.test(text)) {
    return 'OBJECT_NOT_FOUND';
  }
  if (/\b401\b|unauthorized|session expired|revoked|oauth|auth|reconnect|not connected/.test(text)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/insufficient_plan|free calls|payment_failed|\b403\b|\b402\b|forbidden/.test(text)) {
    return 'OBJECT_FORBIDDEN';
  }
  if (/rate_limit|\b429\b|search_limit/.test(text)) {
    return 'UPSTREAM_RATE_LIMITED';
  }
  return 'UPSTREAM_ERROR';
}

function toolFailure(result) {
  const message = oneLine(errorText(result), 500) || '上游工具调用失败';
  return adapterError(message, classify(message));
}

async function callTool(name, args, ctx) {
  const result = await ctx.mcp.call(name, args);
  if (!result) throw adapterError('上游未返回结果', 'UPSTREAM_ERROR');
  if (result.isError) throw toolFailure(result);
  return parseResult(result);
}

function entityFrom(payload, wrapperKeys) {
  if (!isRecord(payload)) throw schemaError('上游对象响应不是 JSON 对象');
  for (const key of wrapperKeys) {
    const value = own(payload, key);
    if (isRecord(value)) return value;
  }
  const data = own(payload, 'data');
  if (isRecord(data)) return data;
  return payload;
}

function ensureEntity(entity, markers, label) {
  if (!isRecord(entity) || Object.keys(entity).length === 0) {
    throw schemaError(`${label}响应不是有效对象`);
  }
  const hasMarker = markers.some((key) => {
    const value = own(entity, key);
    return value !== undefined && value !== null && value !== '';
  });
  if (!hasMarker) throw schemaError(`${label}响应缺少可识别字段`);
  return entity;
}

function withLinks(result, links) {
  if (Object.keys(links).length > 0) result.links = links;
  return result;
}

function parseSimpleId(address, prefix, label) {
  const id = address.slice(prefix.length);
  if (!isSafeId(id)) throw invalidRef(`${label}地址缺少有效标识`);
  return id;
}

function unwrapRow(row, key) {
  if (isRecord(row) && isRecord(row[key])) return row[key];
  return isRecord(row) ? row : {};
}

function postIdOf(row) {
  if (!isRecord(row)) return '';
  const direct = firstString(row, ['post_urn', 'urn', 'linkedin_urn', 'id']);
  if (isSafeId(direct)) return direct;
  if (isRecord(row.post)) {
    const nested = firstString(row.post, ['post_urn', 'urn', 'linkedin_urn', 'id']);
    if (isSafeId(nested)) return nested;
  }
  return '';
}

function commentIdOf(row) {
  if (!isRecord(row)) return '';
  const direct = firstString(row, ['comment_urn', 'urn', 'id']);
  if (isSafeId(direct)) return direct;
  if (isRecord(row.comment)) {
    const nested = firstString(row.comment, ['comment_urn', 'urn', 'id']);
    if (isSafeId(nested)) return nested;
  }
  return '';
}

function authorText(row) {
  let author = firstValue(row, [
    'author_name', 'authorName', 'creator_name', 'creatorName', 'author', 'creator'
  ]);
  if (isRecord(author)) {
    author = firstString(author, ['name', 'full_name', 'fullName', 'username', 'handle', 'headline']);
  }
  return scalarString(author).trim();
}

function numberText(row, keys) {
  return scalarString(firstValue(row, keys)).trim();
}

function postSummary(row) {
  const data = unwrapRow(row, 'post');
  const author = authorText(data);
  const status = firstString(data, ['status', 'state']);
  const content = firstString(data, ['content', 'text', 'body', 'caption', 'title', 'headline', 'summary']);
  const likes = numberText(data, ['likes', 'like_count', 'likes_count', 'reactions', 'reaction_count']);
  const comments = numberText(data, ['comments', 'comment_count', 'comments_count']);
  const parts = [];
  if (author) parts.push(`作者:${author}`);
  if (status) parts.push(`状态:${status}`);
  if (content) parts.push(content);
  if (likes) parts.push(`赞:${likes}`);
  if (comments) parts.push(`评论:${comments}`);
  return oneLine(parts.join(' · ') || '领英帖子', 360);
}

function commentSummary(row) {
  const data = unwrapRow(row, 'comment');
  const author = authorText(data);
  const status = firstString(data, ['status', 'state']);
  const content = firstString(data, ['content', 'text', 'body', 'title', 'summary']);
  const likes = numberText(data, ['likes', 'like_count', 'likes_count', 'reactions', 'reaction_count']);
  const replies = numberText(data, ['replies', 'reply_count', 'replies_count']);
  const parts = [];
  if (author) parts.push(`作者:${author}`);
  if (status) parts.push(`状态:${status}`);
  if (content) parts.push(content);
  if (likes) parts.push(`赞:${likes}`);
  if (replies) parts.push(`回复:${replies}`);
  return oneLine(parts.join(' · ') || '评论', 360);
}

function shapePost(payload) {
  const post = entityFrom(payload, ['post', 'item']);
  ensureEntity(post, POST_MARKERS, '帖子');
  const links = {};
  const urn = firstString(post, ['post_urn', 'urn', 'linkedin_urn']);
  if (isSafeId(urn) && urn.startsWith('urn:li:')) {
    links.reaction = {
      ref: makeRef(`reaction=post=${urn}`),
      text: '当前账号对该帖最近一次排队点赞的状态'
    };
  }
  return withLinks({ type: 'post', data: post }, links);
}

function shapeComment(payload) {
  const comment = entityFrom(payload, ['comment', 'item']);
  ensureEntity(comment, COMMENT_MARKERS, '评论');
  const links = {};
  const postId = firstString(comment, ['post_urn', 'postUrn', 'parent_post_urn', 'post_id', 'postId']);
  if (isSafeId(postId)) {
    links.post = { ref: makeRef(`post=${postId}`), text: '评论所属帖子' };
  }
  const urn = firstString(comment, ['comment_urn', 'urn']);
  if (isSafeId(urn) && urn.startsWith('urn:li:')) {
    links.reaction = {
      ref: makeRef(`reaction=comment=${urn}`),
      text: '当前账号对该评论最近一次排队点赞的状态'
    };
  }
  return withLinks({ type: 'comment', data: comment }, links);
}

async function resolvePost(address, ctx) {
  const id = parseSimpleId(address, 'post=', '帖子');
  const payload = await callTool('taplio_get_post', { id }, ctx);
  return shapePost(payload);
}

async function resolveComment(address, ctx) {
  const urn = parseSimpleId(address, 'comment=', '评论');
  const payload = await callTool('taplio_get_comment', { comment_urn: urn }, ctx);
  return shapeComment(payload);
}

async function resolveReaction(address, ctx) {
  const match = /^reaction=(post|comment)=(.+)$/.exec(address);
  if (!match || !isSafeId(match[2])) {
    throw invalidRef('点赞状态地址应为 reaction=post=<urn> 或 reaction=comment=<urn>');
  }
  const target = match[1];
  const id = match[2];
  const args = target === 'post' ? { post_urn: id } : { comment_urn: id };
  const payload = await callTool('taplio_get_post_like', args, ctx);
  const data = entityFrom(payload, ['like', 'reaction', 'item']);
  ensureEntity(data, REACTION_MARKERS, '点赞状态');
  const links = target === 'post'
    ? { post: { ref: makeRef(`post=${id}`), text: '关联帖子' } }
    : { comment: { ref: makeRef(`comment=${id}`), text: '关联评论' } };
  return withLinks({ type: 'reaction', data }, links);
}

function ensureOnlyKeys(params, allowed) {
  for (const key of params.keys()) {
    if (!allowed.includes(key)) throw invalidRef(`不支持的集合参数：${key}`);
  }
}

function parseStatus(params) {
  const status = params.get('status');
  if (!status) return undefined;
  if (!['scheduled', 'sending', 'sent'].includes(status)) {
    throw invalidRef('status 只能为 scheduled、sending 或 sent');
  }
  return status;
}

function parseDateParam(params, key) {
  const value = params.get(key);
  if (!value) return undefined;
  if (value.length > 64 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw invalidRef(`${key} 不是有效的日期参数`);
  }
  return value;
}

function parseLimit(params) {
  const raw = params.get('limit');
  if (raw === null || raw === '') return undefined;
  const limit = Number(raw);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw invalidRef('limit 必须为 1 到 100 的整数');
  }
  return limit;
}

function parseFilters(kind, params) {
  ensureOnlyKeys(params, kind === 'posts' ? POST_ALLOWED : COMMENT_ALLOWED);
  const filters = {};
  if (kind === 'posts') {
    const status = parseStatus(params);
    if (status !== undefined) filters.status = status;
    const from = parseDateParam(params, 'from');
    if (from !== undefined) filters.from = from;
    const to = parseDateParam(params, 'to');
    if (to !== undefined) filters.to = to;
  }
  const limit = parseLimit(params);
  if (limit !== undefined) filters.limit = limit;
  return filters;
}

function readCursor(params) {
  const cursor = params.get('cursor');
  if (!cursor) return '';
  if (!isSafeId(cursor)) throw invalidRef('cursor 无效');
  return cursor;
}

function readBack(params) {
  if (!params.has('_back')) return [];
  const values = params.getAll('_back');
  for (const value of values) {
    if (value !== '' && !isSafeId(value)) throw invalidRef('分页历史参数无效');
  }
  return values;
}

function parseCollection(address) {
  const match = /^collection=(posts|comments)(?:\?(.*))?$/.exec(address);
  if (!match) throw invalidRef('未知集合地址，应为 collection=posts 或 collection=comments');
  const params = new URLSearchParams(match[2] || '');
  return {
    kind: match[1],
    filters: parseFilters(match[1], params),
    cursor: readCursor(params),
    back: readBack(params)
  };
}

function collectionAddress(kind, filters, cursor, back) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined) params.set(key, String(value));
  }
  if (cursor) params.set('cursor', cursor);
  for (const item of back) params.append('_back', item);
  const query = params.toString();
  return `collection=${kind}${query ? `?${query}` : ''}`;
}

function findArray(container, keys) {
  if (!isRecord(container)) return null;
  for (const key of keys) {
    if (Array.isArray(container[key])) return container[key];
  }
  return null;
}

function listFrom(payload, keys) {
  if (Array.isArray(payload)) return payload;
  let found = findArray(payload, keys);
  if (found) return found;
  for (const wrapper of ['data', 'result', 'response']) {
    const nested = isRecord(payload) ? payload[wrapper] : null;
    if (Array.isArray(nested)) return nested;
    found = findArray(nested, keys);
    if (found) return found;
  }
  return null;
}

function cursorFrom(payload, names) {
  if (!isRecord(payload)) return '';
  let cursor = firstString(payload, names);
  if (cursor) return cursor;
  for (const wrapper of CURSOR_WRAPPERS) {
    const nested = own(payload, wrapper);
    if (!isRecord(nested)) continue;
    cursor = firstString(nested, names);
    if (cursor) return cursor;
  }
  return '';
}

function nextCursorFrom(payload) {
  return cursorFrom(payload, ['next_cursor', 'nextCursor', 'next']);
}

function prevCursorFrom(payload) {
  return cursorFrom(payload, ['prev_cursor', 'previous_cursor', 'prevCursor', 'previousCursor']);
}

function prevLinkState(state, payload) {
  if (state.back.length > 0) {
    const back = state.back.slice();
    const cursor = back.pop() || '';
    return { cursor, back };
  }
  const prev = prevCursorFrom(payload);
  if (isSafeId(prev)) return { cursor: prev, back: [] };
  return null;
}

function buildPageLinks(state, payload) {
  const links = {};
  const next = nextCursorFrom(payload);
  if (isSafeId(next)) {
    const back = [...state.back, state.cursor || ''];
    links.next = {
      ref: makeRef(collectionAddress(state.kind, state.filters, next, back)),
      text: '下一页'
    };
  }
  const prev = prevLinkState(state, payload);
  if (prev) {
    links.prev = {
      ref: makeRef(collectionAddress(state.kind, state.filters, prev.cursor, prev.back)),
      text: '上一页'
    };
  }
  return links;
}

function collectionItem(kind, row) {
  if (!isRecord(row)) throw schemaError('列表项不是 JSON 对象');
  if (kind === 'posts') {
    const id = postIdOf(row);
    if (!id) throw schemaError('帖子列表项缺少可寻址标识');
    return { ref: makeRef(`post=${id}`), text: postSummary(row) };
  }
  const id = commentIdOf(row);
  if (!id) throw schemaError('评论列表项缺少可寻址标识');
  return { ref: makeRef(`comment=${id}`), text: commentSummary(row) };
}

async function resolveCollection(address, ctx) {
  const state = parseCollection(address);
  const args = { ...state.filters };
  if (state.cursor) args.cursor = state.cursor;
  const toolName = state.kind === 'posts' ? 'taplio_list_posts' : 'taplio_list_comments';
  const payload = await callTool(toolName, args, ctx);
  const keys = state.kind === 'posts' ? ['posts', 'items', 'results'] : ['comments', 'items', 'results'];
  const rows = listFrom(payload, keys);
  if (rows === null) throw schemaError('列表响应中缺少数组');
  const items = rows.map((row) => collectionItem(state.kind, row));
  return withLinks({ type: 'collection', data: { items } }, buildPageLinks(state, payload));
}

async function dispatch(local, ctx, signal) {
  if (signal && signal.aborted) throw adapterError('请求已取消', 'REQUEST_ABORTED');
  if (local.startsWith('post=')) return resolvePost(local, ctx);
  if (local.startsWith('comment=')) return resolveComment(local, ctx);
  if (local.startsWith('reaction=')) return resolveReaction(local, ctx);
  if (local.startsWith('collection=')) return resolveCollection(local, ctx);
  throw invalidRef('未知对象地址');
}

export async function resolve(address, options, ctx) {
  const text = typeof address === 'string' ? address : '';
  const local = localAddress(text);
  const signal = options && options.signal;
  try {
    return await dispatch(local, ctx, signal);
  } catch (error) {
    if (error && error.code) throw error;
    const message = error instanceof Error ? error.message : String(error);
    throw adapterError(message, classify(message));
  }
}

function assertNotAborted(options) {
  if (options && options.signal && options.signal.aborted) {
    throw new Error('搜索已取消');
  }
}

function normalizeQuery(query) {
  const text = typeof query === 'string' ? query.trim() : '';
  if (!text) throw new Error('查询词不能为空');
  return text;
}

function recallLimit(options) {
  if (!options) return 10;
  const value = Number(options.recallLimit);
  if (!Number.isFinite(value)) return 10;
  return Math.min(Math.max(Math.floor(value), 1), 100);
}

function searchRows(payload) {
  const rows = listFrom(payload, ['posts', 'results', 'items']);
  if (rows !== null) return rows;
  if (isRecord(payload) && typeof own(payload, 'notice') === 'string') return [];
  throw schemaError('搜索响应中缺少帖子数组');
}

function toSearchResults(rows) {
  const results = [];
  for (const row of rows) {
    if (!isRecord(row)) continue;
    const id = postIdOf(row);
    if (!id) continue;
    results.push({ ref: makeRef(`post=${id}`), text: postSummary(row) });
  }
  return results;
}

function searchResultsFrom(payload) {
  const rows = searchRows(payload);
  if (rows.length === 0) return [];
  const results = toSearchResults(rows);
  if (results.length === 0) throw schemaError('搜索结果缺少可用的帖子标识');
  return results;
}

function searchFailure(started, error) {
  const raw = error instanceof Error ? error.message : String(error || '搜索失败');
  const message = oneLine(raw, 500) || '搜索失败';
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: { kind: 'api', message }
  };
}

export const engine = {
  id: ENGINE_ID,
  group: 'gateway.search',
  name: ENGINE_NAME,
  displayName: 'Taplio 灵感搜索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['linkedin ghostwriting', 'AI agents for B2B SaaS']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        assertNotAborted(options);
        const text = normalizeQuery(query);
        const limit = recallLimit(options);
        const payload = await callTool('taplio_search_inspiration', { query: text, limit }, ctx);
        const results = searchResultsFrom(payload);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return searchFailure(started, error);
      }
    }
  }
};
