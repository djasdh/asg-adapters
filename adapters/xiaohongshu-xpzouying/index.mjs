const ADAPTER_ID = 'xiaohongshu-xpzouying';
const AUTH_TEXT = /登录|login|sign in|cookie|unauth|401|未授权/i;
const NOT_FOUND_TEXT = /不存在|not found|已删除|deleted|404/i;
const COMMENT_CONTAINER = /^(comments?|comment_list|commentList)$/;
const REPLY_KEYS = /^(sub_comments?|subComments?|replies|children|sub_comment_list)$/;

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function invalidRef() {
  return fail(
    'OBJECT_INVALID_REF',
    '地址格式无效：post 需要 <feed_id>|<xsec_token>，comment 需要 <feed_id>|<xsec_token>|<comment_id>'
  );
}

function isObjectLike(value) {
  return value !== null && typeof value === 'object';
}

function oneLine(value, max = 400) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function firstString(values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number') return String(value);
  }
  return '';
}

function pickValue(object, keys) {
  if (!isObjectLike(object)) return undefined;
  for (const key of keys) {
    const value = object[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function firstObject(values) {
  for (const value of values) {
    if (isObjectLike(value) && !Array.isArray(value)) return value;
  }
  return {};
}

function nonEmptyDecoded(part) {
  let value;
  try {
    value = decodeURIComponent(part);
  } catch {
    throw invalidRef();
  }
  if (!value || value.length > 1024 || /[\u0000-\u001f\u007f|]/.test(value)) {
    throw invalidRef();
  }
  return value;
}

function parseRef(address) {
  if (typeof address !== 'string') throw invalidRef();
  const separator = address.indexOf('=');
  if (separator <= 0) throw invalidRef();
  const kind = address.slice(0, separator);
  const parts = address.slice(separator + 1).split('|').map(nonEmptyDecoded);
  if (kind === 'post' && parts.length === 2) {
    return { kind, feedId: parts[0], token: parts[1] };
  }
  if (kind === 'comment' && parts.length === 3) {
    return { kind, feedId: parts[0], token: parts[1], commentId: parts[2] };
  }
  throw invalidRef();
}

function makePostRef(feedId, token) {
  return `${ADAPTER_ID}@post=${encodeURIComponent(feedId)}|${encodeURIComponent(token)}`;
}

function makeCommentRef(feedId, token, commentId) {
  return `${ADAPTER_ID}@comment=${encodeURIComponent(feedId)}|${encodeURIComponent(token)}|${encodeURIComponent(commentId)}`;
}

function resultText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  for (const item of content) {
    if (item?.type === 'text' && typeof item.text === 'string') return item.text;
  }
  return '';
}

function toolErrorCode(message) {
  if (AUTH_TEXT.test(message)) return 'OBJECT_AUTH_REQUIRED';
  if (NOT_FOUND_TEXT.test(message)) return 'OBJECT_NOT_FOUND';
  return '';
}

function throwToolError(result) {
  const message = resultText(result) || '上游工具返回错误';
  const error = new Error(oneLine(message, 300));
  const code = toolErrorCode(message);
  if (code) error.code = code;
  throw error;
}

function structuredOf(result) {
  const value = result.structuredContent;
  return isObjectLike(value) && !Array.isArray(value) ? value : null;
}

function decodePayload(text) {
  let value = String(text).trim();
  for (let i = 0; i < 3; i += 1) {
    if (!value) return null;
    try {
      const parsed = JSON.parse(value);
      if (isObjectLike(parsed)) return parsed;
      if (typeof parsed !== 'string') return null;
      value = parsed.trim();
    } catch {
      return null;
    }
  }
  return null;
}

function unparsedResult(text) {
  if (AUTH_TEXT.test(text)) {
    throw fail('OBJECT_AUTH_REQUIRED', oneLine(text, 300));
  }
  throw new Error(`无法解析上游结果：${oneLine(text, 160)}`);
}

function readToolResult(result) {
  if (!isObjectLike(result)) throw new Error('上游未返回结果');
  if (result.isError) throwToolError(result);
  const structured = structuredOf(result);
  if (structured) return structured;
  const text = resultText(result);
  if (!text) throw new Error('上游返回空结果');
  const payload = decodePayload(text);
  if (payload) return payload;
  throw unparsedResult(text);
}

function cardOf(feed) {
  return feed.note_card || feed.noteCard || feed.note || feed;
}

function feedId(feed) {
  const card = cardOf(feed);
  return firstString([
    feed.id,
    feed.feed_id,
    feed.feedId,
    feed.note_id,
    feed.noteId,
    card.id,
    card.note_id,
    card.noteId
  ]);
}

function feedToken(feed) {
  const card = cardOf(feed);
  return firstString([
    feed.xsec_token,
    feed.xsecToken,
    card.xsec_token,
    card.xsecToken
  ]);
}

function isFeed(feed) {
  return Boolean(feedId(feed) && feedToken(feed));
}

function feedTitle(feed) {
  const card = cardOf(feed);
  return firstString([
    card.display_title,
    card.displayTitle,
    card.title,
    card.name,
    feed.title,
    card.desc,
    card.description,
    feed.desc,
    feed.description
  ]);
}

function feedMeta(info, user) {
  const parts = [];
  const author = firstString([user.nickname, user.nick_name, user.nickName, user.name]);
  if (author) parts.push(`作者 ${author}`);
  const liked = firstString([info.liked_count, info.likedCount, info.like_count, info.likeCount]);
  if (liked) parts.push(`赞 ${liked}`);
  const comments = firstString([info.comment_count, info.commentCount]);
  if (comments) parts.push(`评论 ${comments}`);
  return parts;
}

function feedSummary(feed) {
  const card = cardOf(feed);
  const title = feedTitle(feed);
  const parts = [title || '无标题笔记'];
  const desc = oneLine(pickValue(card, ['desc', 'description']) ?? '', 120);
  if (desc && desc !== title) parts.push(desc);
  const info = firstObject([
    pickValue(card, ['interact_info', 'interactInfo']),
    pickValue(feed, ['interact_info', 'interactInfo'])
  ]);
  const user = firstObject([
    pickValue(card, ['user', 'user_info', 'userInfo']),
    pickValue(feed, ['user', 'user_info', 'userInfo'])
  ]);
  const meta = feedMeta(info, user);
  if (meta.length > 0) parts.push(...meta);
  return oneLine(parts.join(' · '), 400);
}

function feedFromArray(items, out, ids) {
  let matched = false;
  for (const item of items) {
    if (!isFeed(item)) continue;
    matched = true;
    const id = feedId(item);
    if (ids.has(id)) continue;
    ids.add(id);
    out.push(item);
  }
  return matched;
}

function enqueueChildren(node, queue, depth, skipComments) {
  for (const [key, value] of Object.entries(node)) {
    if (!isObjectLike(value)) continue;
    if (skipComments && COMMENT_CONTAINER.test(key)) continue;
    queue.push([value, depth + 1]);
  }
}

function visitSearchNode(node, depth, state) {
  if (!isObjectLike(node) || depth > 6 || state.seen.has(node)) return;
  state.seen.add(node);
  if (Array.isArray(node)) {
    if (!feedFromArray(node, state.out, state.ids)) {
      enqueueChildren(node, state.queue, depth + 1, false);
    }
    return;
  }
  enqueueChildren(node, state.queue, depth + 1, true);
}

function extractFeeds(root) {
  const state = {
    queue: [[root, 0]],
    seen: new Set(),
    out: [],
    ids: new Set()
  };
  while (state.queue.length > 0 && state.out.length < 200) {
    const [node, depth] = state.queue.shift();
    visitSearchNode(node, depth, state);
  }
  return state.out;
}

function feedToResult(feed) {
  const id = feedId(feed);
  const token = feedToken(feed);
  if (!id || !token) return null;
  return {
    ref: makePostRef(id, token),
    text: feedSummary(feed)
  };
}

function positiveLimit(value, fallback) {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) && number > 0 ? Math.min(number, 50) : fallback;
}

function searchFailure(started, message) {
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: { kind: 'api', message: oneLine(message, 300) }
  };
}

function* walkObjects(root, maxDepth) {
  const stack = [[root, 0]];
  while (stack.length > 0) {
    const [node, depth] = stack.pop();
    if (!isObjectLike(node) || depth > maxDepth) continue;
    yield node;
    for (const value of Object.values(node)) {
      if (isObjectLike(value)) stack.push([value, depth + 1]);
    }
  }
}

function commentId(comment) {
  return firstString([comment.id, comment.comment_id, comment.commentId]);
}

function commentRows(value) {
  if (Array.isArray(value)) return value;
  if (!isObjectLike(value)) return [];
  for (const key of ['list', 'items', 'comments', 'data']) {
    if (Array.isArray(value[key])) return value[key];
  }
  return [];
}

function childComments(comment) {
  const rows = [];
  for (const key of Object.keys(comment)) {
    if (REPLY_KEYS.test(key)) rows.push(...commentRows(comment[key]));
  }
  return rows;
}

function walkComment(comment, out, seen, depth) {
  if (!isObjectLike(comment) || depth > 5 || seen.has(comment)) return;
  seen.add(comment);
  if (commentId(comment)) out.push(comment);
  for (const child of childComments(comment)) {
    walkComment(child, out, seen, depth + 1);
  }
}

function collectComments(root) {
  const out = [];
  const seen = new Set();
  for (const node of walkObjects(root, 7)) {
    if (Array.isArray(node)) continue;
    for (const key of Object.keys(node)) {
      if (!COMMENT_CONTAINER.test(key)) continue;
      for (const row of commentRows(node[key])) walkComment(row, out, seen, 0);
    }
  }
  return out;
}

function findComment(root, targetId) {
  for (const node of walkObjects(root, 10)) {
    if (Array.isArray(node)) continue;
    if (commentId(node) === targetId) return node;
  }
  return null;
}

function commentSummary(comment) {
  const content = oneLine(pickValue(comment, ['content', 'text', 'note', 'desc']) ?? '评论', 160);
  const user = firstObject([pickValue(comment, ['user_info', 'userInfo', 'user'])]);
  const author = firstString([user.nickname, user.nick_name, user.nickName, user.name]);
  return author ? `${author}：${content}` : content;
}

function commentLinks(detail, feedIdValue, token) {
  const links = {};
  for (const comment of collectComments(detail)) {
    const id = commentId(comment);
    if (!id) continue;
    links[`comment_${id}`] = {
      ref: makeCommentRef(feedIdValue, token, id),
      text: commentSummary(comment)
    };
  }
  return links;
}

async function fetchDetail(ref, ctx) {
  const result = await ctx.mcp.call('get_feed_detail', {
    feed_id: ref.feedId,
    xsec_token: ref.token,
    load_all_comments: true,
    limit: 20
  });
  const detail = readToolResult(result);
  if (!isObjectLike(detail) || Array.isArray(detail)) {
    throw new Error('笔记详情格式无效');
  }
  return detail;
}

export async function resolve(address, { signal, version }, ctx) {
  const ref = parseRef(address);
  const detail = await fetchDetail(ref, ctx);
  if (ref.kind === 'post') {
    const links = commentLinks(detail, ref.feedId, ref.token);
    const result = { type: 'post', data: detail };
    if (Object.keys(links).length > 0) result.links = links;
    return result;
  }
  const comment = findComment(detail, ref.commentId);
  if (!comment) {
    throw fail('OBJECT_NOT_FOUND', '未在当前笔记详情中找到该评论');
  }
  return {
    type: 'comment',
    data: comment,
    links: {
      post: {
        ref: makePostRef(ref.feedId, ref.token),
        text: feedSummary(detail)
      }
    }
  };
}

export const engine = {
  id: 'gateway.search:xiaohongshu-xpzouying',
  group: 'gateway.search',
  name: 'xiaohongshu-xpzouying',
  displayName: '小红书搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['美食探店', '旅行攻略', '居家收纳']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const keyword = oneLine(query, 200);
        if (!keyword) return searchFailure(started, '搜索关键词不能为空');
        const result = await ctx.mcp.call('search_feeds', { keyword });
        const feeds = extractFeeds(readToolResult(result));
        const limit = positiveLimit(options?.recallLimit, 10);
        const results = feeds
          .map((feed) => feedToResult(feed))
          .filter(Boolean)
          .slice(0, limit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return searchFailure(started, error?.message || String(error));
      }
    }
  }
};
