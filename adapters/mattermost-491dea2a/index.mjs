const ADAPTER_ID = 'mattermost-491dea2a';
const POST_ID = /^[a-z0-9]{26}$/;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function contentText(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  return parts
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join(' ')
    .trim();
}

function upstreamFailure(result) {
  const detail = contentText(result).replace(/\s+/g, ' ').slice(0, 300);
  const lower = detail.toLowerCase();
  const notFoundMarkers = ['not found', 'does not exist', 'no such post', '404'];
  if (notFoundMarkers.some((marker) => lower.includes(marker))) {
    return fail('OBJECT_NOT_FOUND', '帖子不存在或当前用户无权查看');
  }
  const authMarkers = ['unauthorized', 'forbidden', '401', '403', 'authentication', 'access token'];
  if (authMarkers.some((marker) => lower.includes(marker))) {
    return fail('OBJECT_AUTH_REQUIRED', 'Mattermost 凭据无效或权限不足');
  }
  return fail('OBJECT_UPSTREAM_ERROR', detail ? `上游调用失败：${detail}` : '上游调用失败');
}

function parsePayload(result) {
  if (result?.isError) throw upstreamFailure(result);
  const structured = result?.structuredContent;
  if (structured !== undefined && structured !== null) return structured;
  const text = contentText(result);
  if (!text) throw fail('OBJECT_PARSE_ERROR', '上游未返回可解析内容');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('OBJECT_PARSE_ERROR', '上游返回内容不是 JSON');
  }
}

function isPost(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  return typeof value.id === 'string' && POST_ID.test(value.id);
}

function extractPost(payload) {
  const candidates = [
    payload,
    payload?.post,
    payload?.data,
    payload?.data?.post,
    payload?.result,
    payload?.result?.post
  ];
  return candidates.find(isPost) ?? null;
}

function rootLink(post) {
  const rootId = post.root_id;
  if (typeof rootId !== 'string' || !POST_ID.test(rootId) || rootId === post.id) return null;
  return {
    root: {
      ref: `${ADAPTER_ID}@post=${rootId}`,
      text: '线程根帖'
    }
  };
}

export async function resolve(address, { signal }, ctx) {
  const match = /^post=([a-z0-9]{26})$/.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '未知地址，应为 post=<26 位帖子 ID>');

  const result = await ctx.mcp.call(
    'mattermost_491dea2a_get_post',
    { post_id: match[1] },
    { signal }
  );
  const post = extractPost(parsePayload(result));
  if (!post) throw fail('OBJECT_PARSE_ERROR', '上游响应中没有帖子对象');
  if (post.id !== match[1]) throw fail('OBJECT_PARSE_ERROR', '上游返回的帖子 ID 与请求不一致');

  const links = rootLink(post);
  if (!links) return { type: 'post', data: post };
  return { type: 'post', data: post, links };
}

function clean(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function objectKeys(value, order) {
  if (Array.isArray(order) && order.length > 0) return order;
  return Object.keys(value);
}

function normalizeCollection(value, order) {
  if (Array.isArray(value)) return value;
  if (value === null || typeof value !== 'object') return null;
  return objectKeys(value, order)
    .map((key) => value[key])
    .filter((item) => item && typeof item === 'object');
}

function findCollection(root) {
  if (Array.isArray(root)) return root;
  if (root === null || typeof root !== 'object') return null;
  for (const key of ['items', 'results', 'posts']) {
    const items = normalizeCollection(root[key], root.order);
    if (items !== null) return items;
  }
  return null;
}

function extractSearchPosts(payload) {
  const roots = [payload, payload?.data, payload?.data?.data];
  for (const root of roots) {
    const items = findCollection(root);
    if (items !== null) return items;
  }
  throw fail('OBJECT_PARSE_ERROR', '无法解析搜索结果');
}

function postToResult(post) {
  if (!isPost(post)) return null;
  const message = clean(post.message).slice(0, 500) || '（无正文）';
  const meta = [];
  if (typeof post.user_id === 'string') meta.push(`用户 ${post.user_id}`);
  if (typeof post.channel_id === 'string') meta.push(`频道 ${post.channel_id}`);
  const prefix = meta.join(' · ');
  const text = prefix ? `${prefix}：${message}` : message;
  return { ref: `${ADAPTER_ID}@post=${post.id}`, text: clean(text) };
}

function recallLimit(options) {
  const limit = Number(options?.recallLimit);
  if (Number.isInteger(limit) && limit > 0) return Math.min(limit, 50);
  return 20;
}

export const engine = {
  id: 'gateway.search:mattermost-491dea2a',
  group: 'gateway.search',
  name: 'mattermost',
  displayName: 'Mattermost 帖子',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['发布说明', '部署 回滚']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const text = clean(query);
        if (!text) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'api', message: '查询词不能为空' }
          };
        }
        const limit = recallLimit(options);
        const result = await ctx.mcp.call(
          'mattermost_491dea2a_search_posts',
          { query: text, limit },
          { signal: options?.signal }
        );
        const posts = extractSearchPosts(parsePayload(result));
        const results = posts.map(postToResult).filter(Boolean).slice(0, limit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: 'api',
            message: error?.message ? String(error.message) : '搜索失败'
          }
        };
      }
    }
  }
};
