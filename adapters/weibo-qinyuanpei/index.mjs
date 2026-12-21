const ADAPTER = 'weibo-qinyuanpei';
const FEED_LIMIT = 100;
const MAX_TRENDS = 100;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function invalidRef(message = '未知地址') {
  return fail(message, 'OBJECT_INVALID_REF');
}

function notFound(message = '对象不存在或不可见') {
  return fail(message, 'OBJECT_NOT_FOUND');
}

function upstreamMessage(result) {
  const content = result?.content;
  if (Array.isArray(content)) {
    const block = content.find((item) => item?.type === 'text' && item.text);
    if (block) return String(block.text).trim().slice(0, 500);
  }
  return typeof result?.message === 'string' ? result.message : '';
}

function callError(result) {
  const message = upstreamMessage(result) || '上游微博 MCP 调用失败';
  const code = /登录|auth|cookie|visitor|401|403/i.test(message)
    ? 'OBJECT_AUTH_REQUIRED'
    : 'OBJECT_UPSTREAM';
  return fail(message, code);
}

function contentText(result) {
  const content = result?.content;
  if (!Array.isArray(content)) return '';
  const block = content.find((item) => item?.type === 'text');
  return typeof block?.text === 'string' ? block.text : '';
}

function unwrapResult(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const keys = Object.keys(value);
    if (keys.length === 1 && keys[0] === 'result') return value.result;
  }
  return value;
}

function parseText(result) {
  const text = contentText(result);
  if (!text) throw fail('上游未返回内容', 'OBJECT_UPSTREAM');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游返回不是有效 JSON', 'OBJECT_UPSTREAM');
  }
}

function structuredValue(result) {
  const value = result?.structuredContent;
  if (value === undefined || value === null) return undefined;
  return unwrapResult(value);
}

async function callList(tool, args, ctx) {
  const result = await ctx.mcp.call(tool, args);
  if (!result || result.isError) throw callError(result);
  let value = structuredValue(result);
  if (!Array.isArray(value)) value = unwrapResult(parseText(result));
  if (!Array.isArray(value)) throw fail('上游集合返回格式异常', 'OBJECT_UPSTREAM');
  return value;
}

async function callObject(tool, args, ctx) {
  const result = await ctx.mcp.call(tool, args);
  if (!result || result.isError) throw callError(result);
  let value = structuredValue(result);
  if (value === undefined) value = unwrapResult(parseText(result));
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    value = unwrapResult(parseText(result));
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw fail('上游对象返回格式异常', 'OBJECT_UPSTREAM');
  }
  return value;
}

function plainText(value, max = 180) {
  const text = String(value ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1))}…`;
}

function parseLimit(raw, fallback, max) {
  const value = Number.parseInt(raw ?? '', 10);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(Math.max(value, 1), max);
}

function userRef(user) {
  if (!user || user.id === undefined || user.id === null) return null;
  return `${ADAPTER}@user=${user.id}`;
}

function postSearchRef(post, keyword) {
  const uid = post?.user?.id;
  const id = post?.id;
  if (uid === undefined || uid === null || id === undefined || id === null) return null;
  return `${ADAPTER}@post=${uid}:${id}?q=${encodeURIComponent(keyword)}`;
}

function userSummary(user) {
  const name = plainText(user.screen_name, 60) || '未命名用户';
  const description = plainText(user.description, 100);
  const head = `用户：${name}（UID ${user.id}）`;
  return description ? `${head} ${description}` : head;
}

function postSummary(post) {
  const time = plainText(post?.created_at, 40);
  const name = plainText(post?.user?.screen_name, 40);
  const body = plainText(post?.raw_text || post?.text, 160) || '（无正文）';
  return plainText(`微博：${time}${name ? ` ${name}` : ''}：${body}`, 240);
}

function trendSummary(item) {
  const description = plainText(item.description, 120) || `热搜第 ${item.id} 位`;
  return Number(item.trending) > 0 ? `${description}（热度 ${item.trending}）` : description;
}

function postLinks(post, fallbackUid) {
  const rawId = post?.user?.id ?? fallbackUid;
  if (rawId === undefined || rawId === null) return {};
  return {
    author: {
      ref: `${ADAPTER}@user=${rawId}`,
      text: plainText(post?.user?.screen_name, 40) || '作者'
    }
  };
}

async function resolveUser(address, ctx) {
  const match = /^user=(\d+)$/.exec(address);
  if (!match) throw invalidRef('用户地址应为 user=<uid>');
  const uid = match[1];
  const user = await callObject('get_profile', { uid: Number(uid) }, ctx);
  if (Object.keys(user).length === 0) throw notFound(`未找到用户 ${uid}`);
  if (user.id === undefined || String(user.id) !== uid) {
    throw notFound(`用户 ${uid} 的资料不匹配`);
  }
  return {
    type: 'user',
    data: user,
    links: {
      posts: { ref: `${ADAPTER}@posts=${uid}`, text: '该用户近期微博' }
    }
  };
}

async function locatePost(uid, id, query, ctx) {
  const list = query
    ? await callList('search_content', { keyword: query, limit: FEED_LIMIT, page: 1 }, ctx)
    : await callList('get_feeds', { uid: Number(uid), limit: FEED_LIMIT }, ctx);
  return list.find((item) => item && String(item.id) === id);
}

async function resolvePost(address, ctx) {
  const match = /^post=(\d+):(\d+)(?:\?(.*))?$/.exec(address);
  if (!match) throw invalidRef('微博地址应为 post=<uid>:<id>');
  const uid = match[1];
  const id = match[2];
  const query = new URLSearchParams(match[3] || '').get('q') || '';
  const post = await locatePost(uid, id, query, ctx);
  if (!post) throw notFound(`未找到微博 ${id}`);
  return { type: 'post', data: post, links: postLinks(post, uid) };
}

async function resolvePosts(address, ctx) {
  const match = /^posts=(\d+)(?:\?(.*))?$/.exec(address);
  if (!match) throw invalidRef('微博列表地址应为 posts=<uid>');
  const uid = match[1];
  const params = new URLSearchParams(match[2] || '');
  const limit = parseLimit(params.get('limit'), 20, FEED_LIMIT);
  const list = await callList('get_feeds', { uid: Number(uid), limit }, ctx);
  const items = list
    .filter((post) => post && post.id !== undefined && post.id !== null)
    .map((post) => ({
      ref: `${ADAPTER}@post=${uid}:${post.id}`,
      text: postSummary(post)
    }));
  return { type: 'posts', data: { items } };
}

async function resolveTrend(address, ctx) {
  const match = /^trend=(\d+)$/.exec(address);
  if (!match) throw invalidRef('热搜地址应为 trend=<rank>');
  const rank = Number(match[1]);
  if (rank >= MAX_TRENDS) throw invalidRef(`热搜排名超出范围（0-${MAX_TRENDS - 1}）`);
  const list = await callList('get_trendings', { limit: rank + 1 }, ctx);
  const item = list.find((entry, index) => Number(entry?.id ?? index) === rank);
  if (!item) throw notFound(`当前热搜榜没有排名 ${rank}`);
  return {
    type: 'trend',
    data: item,
    links: {
      trends: { ref: `${ADAPTER}@trends=hot`, text: '当前热搜榜' }
    }
  };
}

async function resolveTrends(address, ctx) {
  const match = /^trends=hot(?:\?(.*))?$/.exec(address);
  if (!match) throw invalidRef('热搜榜地址应为 trends=hot');
  const params = new URLSearchParams(match[1] || '');
  const limit = parseLimit(params.get('limit'), 50, MAX_TRENDS);
  const list = await callList('get_trendings', { limit }, ctx);
  const items = list.map((item, index) => {
    const entry = item || {};
    const rank = Number.isInteger(entry.id) ? entry.id : index;
    return {
      ref: `${ADAPTER}@trend=${rank}`,
      text: trendSummary({ ...entry, id: rank })
    };
  });
  return { type: 'trends', data: { items } };
}

export async function resolve(address, options, ctx) {
  const raw = String(address ?? '');
  try {
    if (raw.startsWith('user=')) return await resolveUser(raw, ctx);
    if (raw.startsWith('post=')) return await resolvePost(raw, ctx);
    if (raw.startsWith('posts=')) return await resolvePosts(raw, ctx);
    if (raw.startsWith('trend=')) return await resolveTrend(raw, ctx);
    if (raw.startsWith('trends=')) return await resolveTrends(raw, ctx);
    throw invalidRef();
  } catch (error) {
    if (error && error.code) throw error;
    throw fail(error?.message || '读取失败', 'OBJECT_UPSTREAM');
  }
}

function searchLimit(options) {
  return parseLimit(options?.recallLimit, 10, 50);
}

function searchFailure(started, error) {
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: { kind: 'api', message: error?.message || '搜索失败' }
  };
}

function addUserResult(results, user, limit) {
  if (results.length >= limit || !user) return;
  const ref = userRef(user);
  if (ref) results.push({ ref, text: userSummary(user) });
}

function addPostResult(results, post, keyword, limit) {
  if (results.length >= limit || !post) return;
  const ref = postSearchRef(post, keyword);
  if (ref) results.push({ ref, text: postSummary(post) });
}

function buildSearchResults(postOutcome, userOutcome, keyword, limit) {
  const posts = postOutcome.status === 'fulfilled' ? postOutcome.value : [];
  const users = userOutcome.status === 'fulfilled' ? userOutcome.value : [];
  const results = [];
  const total = Math.max(posts.length, users.length);
  for (let i = 0; i < total; i += 1) {
    if (results.length >= limit) break;
    addUserResult(results, users[i], limit);
    addPostResult(results, posts[i], keyword, limit);
  }
  return results;
}

function bothSearchCallsFailed(postOutcome, userOutcome, results) {
  return results.length === 0 && postOutcome.status === 'rejected' && userOutcome.status === 'rejected';
}

export const engine = {
  id: 'gateway.search:weibo-qinyuanpei',
  group: 'gateway.search',
  name: 'weibo-qinyuanpei',
  displayName: '微博搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['雷军', '人工智能', '春晚']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const keyword = String(query ?? '').trim();
        if (!keyword) return searchFailure(started, new Error('搜索词不能为空'));
        const limit = searchLimit(options);
        const [postOutcome, userOutcome] = await Promise.allSettled([
          callList('search_content', { keyword, limit, page: 1 }, ctx),
          callList('search_users', { keyword, limit: Math.min(limit, 20), page: 1 }, ctx)
        ]);
        const results = buildSearchResults(postOutcome, userOutcome, keyword, limit);
        if (bothSearchCallsFailed(postOutcome, userOutcome, results)) {
          return searchFailure(started, postOutcome.reason);
        }
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return searchFailure(started, error);
      }
    }
  }
};
