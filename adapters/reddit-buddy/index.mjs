const ADAPTER = 'reddit-buddy';
const DETAILS_SOURCE = 'reddit_buddy_get_post_details';
const SEARCH_SOURCE = 'reddit_buddy_search';
const REDDIT_HOST = /^(?:www\.|old\.|new\.)?reddit\.com$/i;
const ID_RE = /^[a-z0-9]{1,24}$/i;
const AUTH_RE = /auth|credential|client[_ -]?(id|secret)|401|unauthori[sz]ed|token|凭据/i;

function fail(message, code) {
  throw Object.assign(new Error(message), { code });
}

function invalid(message = '无效的 Reddit 帖文地址') {
  fail(message, 'OBJECT_INVALID_REF');
}

function isRecord(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isContainer(value) {
  return isRecord(value) || Array.isArray(value);
}

function isId(value) {
  return typeof value === 'string' && ID_RE.test(value);
}

function idString(value) {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function redditUrl(raw) {
  let text = String(raw ?? '').trim();
  if (text.startsWith('/')) text = 'https://www.reddit.com' + text;
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || !REDDIT_HOST.test(url.hostname)) return null;
  return url;
}

function parsePath(segs) {
  const ci = segs.indexOf('comments');
  if (ci < 0) return null;
  const prefixOk = ci === 0 || (ci === 2 && segs[0].toLowerCase() === 'r');
  if (!prefixOk) return null;
  const postId = segs[ci + 1];
  if (!isId(postId)) return null;
  const tail = segs.slice(ci + 2);
  const commentPath = tail.length >= 2 && tail[tail.length - 2] === 'comment';
  if (commentPath) {
    return {
      segs,
      postId,
      commentId: tail[tail.length - 1],
      baseLen: segs.length - 2,
      commentPath: true,
    };
  }
  if (tail.length > 1) return null;
  return { segs, postId, commentId: null, baseLen: segs.length, commentPath: false };
}

function parseTarget(raw, wantComment) {
  const url = redditUrl(raw);
  if (!url) return null;
  const path = parsePath(url.pathname.split('/').filter(Boolean));
  if (!path) return null;
  if (wantComment && !path.commentPath) return null;
  if (!wantComment && path.commentPath) return null;
  if (path.commentId !== null && !isId(path.commentId)) return null;
  const postPath = '/' + path.segs.slice(0, path.baseLen).join('/') + '/';
  return { ...path, postUrl: 'https://www.reddit.com' + postPath };
}

function parseAddress(address) {
  const match = /^(post|comment)=(.+)$/s.exec(String(address ?? '').trim());
  if (!match) invalid();
  const target = parseTarget(match[2], match[1] === 'comment');
  if (!target) invalid();
  return { kind: match[1], ...target };
}

function responseText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function tryParseJson(text) {
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text);
  const body = fenced ? fenced[1].trim() : text;
  try {
    return JSON.parse(body);
  } catch {
    // 继续尝试截取首个对象。
  }
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) return undefined;
  try {
    return JSON.parse(body.slice(start, end + 1));
  } catch {
    return undefined;
  }
}

function parsePayload(result) {
  const structured = result?.structuredContent;
  if (structured !== undefined && structured !== null) return structured;
  const text = responseText(result);
  if (!text) fail('Reddit 上游未返回内容', 'UPSTREAM_INVALID_RESPONSE');
  const parsed = tryParseJson(text);
  if (parsed === undefined) {
    fail('Reddit 上游返回的是非 JSON 文本，无法映射为业务对象', 'UPSTREAM_INVALID_RESPONSE');
  }
  return parsed;
}

function upstreamError(result) {
  const detail = oneLine(responseText(result)).slice(0, 300);
  if (AUTH_RE.test(detail)) {
    fail('Reddit 上游要求或拒绝了 API 凭据：' + (detail || '未提供详情'), 'OBJECT_AUTH_REQUIRED');
  }
  fail('Reddit 上游返回错误' + (detail ? '：' + detail : ''), 'UPSTREAM_ERROR');
}

function classifyThrown(error) {
  const message = String(error?.message || error || '未知错误');
  const code = AUTH_RE.test(message) ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR';
  return Object.assign(new Error('Reddit 上游调用失败：' + message), { code });
}

async function callTool(ctx, source, args, signal) {
  let result;
  try {
    result = await ctx.mcp.call(source, args, { signal });
  } catch (error) {
    if (signal?.aborted || error?.name === 'AbortError') throw error;
    throw classifyThrown(error);
  }
  if (!result || result.isError) upstreamError(result);
  return parsePayload(result);
}

function hintedKind(value) {
  if (typeof value.title === 'string' || typeof value.permalink === 'string') return 'post';
  if (typeof value.body === 'string') return 'comment';
  return null;
}

function entityId(value) {
  if (!isRecord(value)) return null;
  const name = typeof value.name === 'string' ? value.name : '';
  if (name.startsWith('t3_')) return { kind: 'post', id: name.slice(3) };
  if (name.startsWith('t2_')) return { kind: 'comment', id: name.slice(3) };
  const id = idString(value.id);
  const kind = hintedKind(value);
  return id && kind ? { kind, id } : null;
}

function matchesEntity(value, kind, id) {
  const meta = entityId(value);
  return !!meta && meta.kind === kind && meta.id === id;
}

function children(value) {
  return Array.isArray(value) ? value : Object.values(value);
}

function findEntity(root, kind, id) {
  const stack = [root];
  const seen = new Set();
  while (stack.length) {
    const current = stack.pop();
    if (!isContainer(current) || seen.has(current)) continue;
    seen.add(current);
    if (matchesEntity(current, kind, id)) return current;
    stack.push(...children(current));
  }
  return null;
}

function isPostish(value) {
  const meta = entityId(value);
  return !!meta && meta.kind === 'post';
}

function isPostArray(value) {
  return Array.isArray(value) && value.some(isPostish);
}

function findPostList(root) {
  const stack = [root];
  const seen = new Set();
  while (stack.length) {
    const current = stack.pop();
    if (!isContainer(current) || seen.has(current)) continue;
    seen.add(current);
    if (isPostArray(current)) return current;
    stack.push(...children(current));
  }
  return [];
}

function withoutComments(post) {
  const data = { ...post };
  delete data.comments;
  return data;
}

export async function resolve(address, { signal }, ctx) {
  const target = parseAddress(address);
  const payload = await callTool(ctx, DETAILS_SOURCE, { url: target.postUrl }, signal);
  const post = findEntity(payload, 'post', target.postId);
  if (!post) fail('上游响应中未找到对应帖文', 'UPSTREAM_INVALID_RESPONSE');
  if (target.kind === 'post') {
    return { type: 'post', data: withoutComments(post) };
  }
  const comment = findEntity(payload, 'comment', target.commentId);
  if (!comment) fail('该评论不存在、已删除或不在上游返回的评论树中', 'OBJECT_NOT_FOUND');
  const title = oneLine(post.title) || '帖文 ' + target.postId;
  return {
    type: 'comment',
    data: comment,
    links: {
      post: {
        ref: ADAPTER + '@post=' + target.postUrl,
        text: title,
      },
    },
  };
}

function fallbackPostUrl(post) {
  const meta = entityId(post);
  const id = meta?.kind === 'post' ? meta.id : '';
  const subreddit = typeof post.subreddit === 'string' ? post.subreddit : '';
  if (!isId(id) || !isId(subreddit)) return null;
  return 'https://www.reddit.com/r/' + subreddit + '/comments/' + id + '/';
}

function postRef(post) {
  for (const key of ['permalink', 'url']) {
    const raw = post[key];
    if (typeof raw !== 'string' || !raw) continue;
    const target = parseTarget(raw, false);
    if (target) return ADAPTER + '@post=' + target.postUrl;
  }
  const url = fallbackPostUrl(post);
  return url ? ADAPTER + '@post=' + url : null;
}

function countPart(label, value) {
  return value === undefined || value === null ? '' : label + '=' + oneLine(value);
}

function prefixed(prefix, value) {
  const text = oneLine(value);
  return text ? prefix + text : '';
}

function searchText(post) {
  const body = oneLine(post.selftext ?? post.body ?? '').slice(0, 240);
  return [
    prefixed('r/', post.subreddit),
    oneLine(post.title),
    prefixed('u/', post.author),
    countPart('score', post.score),
    countPart('comments', post.num_comments),
    body,
  ]
    .filter(Boolean)
    .join(' | ');
}

async function search(query, options, ctx) {
  const started = Date.now();
  const text = oneLine(query);
  if (!text) {
    return { ok: false, latencyMs: 0, error: { kind: 'invalid', message: '搜索词不能为空' } };
  }
  try {
    const payload = await callTool(ctx, SEARCH_SOURCE, { query: text }, options?.signal);
    const posts = findPostList(payload).filter(isPostish);
    const requested = Math.floor(Number(options?.recallLimit) || 10);
    const limit = Math.max(1, requested);
    const results = [];
    for (const post of posts) {
      if (results.length >= limit) break;
      const ref = postRef(post);
      if (ref) results.push({ ref, text: searchText(post) || ref });
    }
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: String(error?.message || 'Reddit 搜索失败') },
    };
  }
}

export const engine = {
  id: 'gateway.search:reddit-buddy',
  group: 'gateway.search',
  name: 'reddit-buddy',
  displayName: 'Reddit 帖文搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['self hosted photo gallery', 'home espresso machine recommendations'],
    },
  ],
  runtime: { kind: 'search', search },
};
