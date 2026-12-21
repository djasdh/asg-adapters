const ADAPTER_ID = 'weir-x-twitter-data-2b8d679a';
const PREFIX = `${ADAPTER_ID}@`;
const POST_ID = /^\d{1,20}$/;
const HANDLE = /^[A-Za-z0-9_]{1,15}$/;
const API_KINDS = new Set(['usage', 'limits']);
const SEARCH_TOOL = 'weir_x_search';
const SEARCH_KEYS = ['posts', 'results', 'tweets', 'items', 'data', 'list'];

function makeRef(type, value) {
  return `${ADAPTER_ID}@${type}=${value}`;
}

function invalid(message = '未知对象地址') {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function first(...values) {
  for (const value of values) {
    if (value != null && value !== '') return value;
  }
  return undefined;
}

function isObject(value) {
  return value !== null && typeof value === 'object';
}

function resultText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const parts = [];
  for (const item of content) {
    if (item?.type === 'text' && typeof item.text === 'string') parts.push(item.text);
  }
  return parts.join('\n');
}

function classify(text) {
  if (/auth|unauthor|forbidden|401|403|api.?key|oauth|token|credential/i.test(text)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/not found|no such|404|does not exist/i.test(text)) return 'OBJECT_NOT_FOUND';
  return undefined;
}

function resultError(result) {
  const message = resultText(result).trim() || '上游调用失败';
  const code = classify(message);
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function payload(result) {
  if (result?.isError) throw resultError(result);
  if (result?.structuredContent != null) return result.structuredContent;
  const text = resultText(result).trim();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function callTool(ctx, tool, args) {
  const result = await ctx.mcp.call(tool, args);
  return payload(result);
}

function isArgumentError(err) {
  const message = String(err?.message ?? err);
  if (classify(message)) return false;
  return /invalid|missing|required|expected|parameter|argument|schema|validation/i.test(message);
}

async function callWithCandidates(ctx, tool, candidates) {
  let lastError;
  for (const args of candidates) {
    try {
      return await callTool(ctx, tool, args);
    } catch (err) {
      lastError = err;
      if (!isArgumentError(err)) break;
    }
  }
  throw lastError;
}

function isEmptyObject(data) {
  return isObject(data) && !Array.isArray(data) && Object.keys(data).length === 0;
}

function ensureData(data) {
  if (data == null || isEmptyObject(data)) {
    throw Object.assign(new Error('上游未返回对象数据'), { code: 'OBJECT_NOT_FOUND' });
  }
  return data;
}

function postArgs(id) {
  const url = `https://x.com/i/web/status/${id}`;
  return [{ id }, { url }, { post_id: id }, { tweet_id: id }, { post: id }];
}

function profileArgs(handle) {
  const url = `https://x.com/${handle}`;
  return [
    { username: handle },
    { url },
    { handle },
    { user: handle },
    { screen_name: handle },
    { id: handle }
  ];
}

function threadArgs(id) {
  const url = `https://x.com/i/web/status/${id}`;
  return [{ id }, { url }, { post_id: id }, { tweet_id: id }, { thread_id: id }];
}

function localAddress(address) {
  const raw = String(address ?? '').trim();
  if (raw.startsWith(PREFIX)) return raw.slice(PREFIX.length);
  return raw;
}

async function resolvePost(value, ctx) {
  if (!POST_ID.test(value)) throw invalid('无效的帖子 ID');
  const data = await callWithCandidates(ctx, 'weir_x_get_post', postArgs(value));
  return { type: 'post', data: ensureData(data) };
}

async function resolveProfile(value, ctx) {
  const handle = value.replace(/^@/, '');
  if (!HANDLE.test(handle)) throw invalid('无效的 X 用户名');
  const data = await callWithCandidates(ctx, 'weir_x_get_user', profileArgs(handle));
  return { type: 'profile', data: ensureData(data) };
}

async function resolveThread(value, ctx) {
  if (!POST_ID.test(value)) throw invalid('无效的线程 ID');
  const data = await callWithCandidates(ctx, 'weir_x_get_thread', threadArgs(value));
  return {
    type: 'thread',
    data: ensureData(data),
    links: {
      post: { ref: makeRef('post', value), text: '线程对应的帖子' }
    }
  };
}

async function resolveApi(kind, ctx) {
  if (!API_KINDS.has(kind)) throw invalid('API 对象仅支持 usage 或 limits');
  const tool = kind === 'usage' ? 'weir_x_get_usage' : 'weir_x_get_limits';
  const data = await callTool(ctx, tool, {});
  return { type: 'api', data: ensureData(data) };
}

export async function resolve(address, _options, ctx) {
  const match = /^(post|profile|thread|api)=(.+)$/.exec(localAddress(address));
  if (!match) throw invalid();
  const type = match[1];
  const value = match[2];
  if (type === 'post') return resolvePost(value, ctx);
  if (type === 'profile') return resolveProfile(value, ctx);
  if (type === 'thread') return resolveThread(value, ctx);
  return resolveApi(value, ctx);
}

function canDescend(node, depth) {
  return isObject(node) && depth <= 4;
}

function findPosts(node, depth = 0) {
  if (Array.isArray(node)) return node;
  if (!canDescend(node, depth)) return [];
  for (const key of SEARCH_KEYS) {
    const found = findPosts(node[key], depth + 1);
    if (found.length) return found;
  }
  return [];
}

function validPostId(value) {
  return POST_ID.test(String(value ?? ''));
}

function postIdOf(item) {
  if (!isObject(item)) return undefined;
  const direct = first(item.id_str, item.id, item.post_id, item.tweet_id, item.rest_id);
  if (validPostId(direct)) return String(direct);
  const source = first(item.url, item.link, item.permalink, item.href);
  const match = /(?:status|statuses)\/(\d+)/.exec(String(source ?? ''));
  return match ? match[1] : undefined;
}

function postTextOf(item, id) {
  const author = first(
    item?.author?.username,
    item?.author?.screen_name,
    item?.username,
    item?.user?.username,
    item?.user?.screen_name,
    item?.handle
  );
  const body = first(item?.text, item?.full_text, item?.note_tweet?.text, item?.content);
  const parts = [];
  if (author) parts.push(`@${String(author).replace(/^@/, '')}`);
  if (body) parts.push(String(body));
  if (!parts.length) parts.push('X 帖子');
  parts.push(`https://x.com/i/web/status/${id}`);
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

function toSearchResult(item) {
  const post = isObject(item?.post) ? item.post : item;
  const id = postIdOf(post);
  if (id === undefined) return undefined;
  return { ref: makeRef('post', id), text: postTextOf(post, id) };
}

function collectResults(data, limit) {
  const results = [];
  for (const item of findPosts(data)) {
    const result = toSearchResult(item);
    if (result) results.push(result);
    if (results.length >= limit) break;
  }
  return results;
}

function clampLimit(recallLimit) {
  const n = Number(recallLimit);
  if (!Number.isFinite(n) || n <= 0) return 20;
  return Math.min(Math.max(1, Math.floor(n)), 100);
}

function fail(started, message) {
  return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message } };
}

export const engine = {
  id: 'gateway.search:weir-x-twitter-data-2b8d679a',
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'Weir X 帖子搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['from:OpenAI agents', '"AI agents" lang:en -is:retweet', 'x.com AI coding']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const text = String(query ?? '').trim();
      if (!text) return fail(started, '查询不能为空');
      try {
        const limit = clampLimit(options?.recallLimit);
        const data = await callWithCandidates(ctx, SEARCH_TOOL, [
          { query: text, limit },
          { query: text }
        ]);
        return { ok: true, latencyMs: Date.now() - started, results: collectResults(data, limit) };
      } catch (err) {
        return fail(started, String(err?.message ?? err));
      }
    }
  }
};
