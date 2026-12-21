const ADAPTER_ID = 'zernio-3aabde01';
const POST_REF_PREFIX = `${ADAPTER_ID}@post=`;
const POST_TOOL = 'call_operation';

function oneLine(value, max = 500) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function textOf(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  return blocks
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
    .trim();
}

function statusOf(message, status) {
  if (typeof status === 'number') return status;
  const match = /(?:^|\D)(401|403|404|429)(?:\D|$)/.exec(message || '');
  return match ? Number(match[1]) : 0;
}

function upstreamFailure(message, status) {
  const text = oneLine(message || '上游读取失败', 500);
  const code = statusOf(text, status);
  if (code === 401 || code === 403) {
    return Object.assign(new Error(text), { code: 'OBJECT_AUTH_REQUIRED' });
  }
  if (code === 404) {
    return Object.assign(new Error(text), { code: 'OBJECT_NOT_FOUND' });
  }
  if (code === 429) {
    return Object.assign(new Error(text), { code: 'OBJECT_RATE_LIMITED' });
  }
  if (/unauth|sign in|api key|token/i.test(text)) {
    return Object.assign(new Error(text), { code: 'OBJECT_AUTH_REQUIRED' });
  }
  return Object.assign(new Error(text), { code: 'OBJECT_UPSTREAM_ERROR' });
}

function checkEnvelope(body) {
  if (!isObject(body)) return body;
  const error = body.error;
  if (!error || body.data !== undefined) return body;
  const message = typeof error === 'string'
    ? error
    : (error.message || error.code || JSON.stringify(error));
  const status = typeof error === 'object' && error ? (error.status ?? body.status) : body.status;
  throw upstreamFailure(message, status);
}

function decodeResult(result) {
  const text = textOf(result);
  if (result?.isError) throw upstreamFailure(text || '上游返回错误');
  if (isObject(result?.structuredContent)) return checkEnvelope(result.structuredContent);
  if (!text) throw new Error('上游返回空响应');
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error('上游返回非 JSON 响应');
  }
  return checkEnvelope(body);
}

async function callOperation(ctx, operationId, args) {
  const result = await ctx.mcp.call(POST_TOOL, {
    operationId,
    arguments: args
  });
  const body = decodeResult(result);
  if (!isObject(body)) throw new Error('上游响应格式无效');
  return body;
}

function listPayload(body) {
  for (const node of [body, body?.data]) {
    if (!isObject(node)) continue;
    const rows = [node.data, node.posts, node.items].find(Array.isArray);
    if (rows) {
      return {
        rows,
        pagination: node.pagination ?? body.pagination ?? {}
      };
    }
  }
  throw new Error('上游列表响应缺少帖子数组');
}

function singlePost(body) {
  let node = body;
  for (let depth = 0; depth < 3; depth += 1) {
    if (!isObject(node)) break;
    const next = node.post ?? (isObject(node.data) ? node.data : null);
    if (!next) break;
    node = next;
  }
  if (!isObject(node) || typeof node.id !== 'string' || !node.id) {
    throw new Error('上游帖子响应缺少 id');
  }
  return node;
}

async function listPosts(ctx, filters) {
  const args = { limit: filters.limit };
  if (filters.search) args.search = filters.search;
  if (filters.cursor) args.cursor = filters.cursor;
  const body = await callOperation(ctx, 'listPosts', args);
  return listPayload(body);
}

function refOf(id) {
  return `${POST_REF_PREFIX}${encodeURIComponent(id)}`;
}

function platformNames(platforms) {
  if (!Array.isArray(platforms)) return '';
  return platforms
    .map((platform) => (typeof platform === 'string' ? platform : platform?.platform))
    .filter(Boolean)
    .join(',');
}

function summarize(post) {
  const status = oneLine(post.status, 40);
  const platforms = platformNames(post.platforms);
  const title = oneLine(post.title || post.content, 240);
  const parts = [`post ${post.id}`];
  if (status) parts.push(`[${status}]`);
  if (platforms) parts.push(`{${platforms}}`);
  if (title) parts.push(`: ${title}`);
  return oneLine(parts.join(' '), 1000);
}

function candidateOf(post) {
  if (!isObject(post) || typeof post.id !== 'string' || !post.id) return null;
  return { ref: refOf(post.id), text: summarize(post) };
}

function recallLimit(options) {
  const requested = Number(options?.recallLimit);
  if (!Number.isFinite(requested) || requested <= 0) return 20;
  return Math.min(Math.trunc(requested), 50);
}

function invalidRef() {
  return Object.assign(new Error('无效的 post 地址，应为 post=<id>'), {
    code: 'OBJECT_INVALID_REF'
  });
}

export async function resolve(address, { signal, version }, ctx) {
  const match = /^post=([^&\s]+)$/.exec(address);
  if (!match) throw invalidRef();
  let id;
  try {
    id = decodeURIComponent(match[1]);
  } catch {
    throw invalidRef();
  }
  if (!id || id.length > 200 || /[\s\u0000-\u001f]/.test(id)) throw invalidRef();
  if (signal?.aborted) throw new Error('读取已取消');
  const body = await callOperation(ctx, 'getPost', { postId: id });
  return { type: 'post', data: singlePost(body) };
}

export const engine = {
  id: 'gateway.search:zernio-posts',
  group: 'gateway.search',
  name: 'zernio-posts',
  displayName: 'Zernio 帖子',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        '产品发布公告',
        'failed scheduled post',
        'Instagram campaign update'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const search = oneLine(query, 500);
        if (!search) throw new Error('query 不能为空');
        const { rows } = await listPosts(ctx, {
          limit: recallLimit(options),
          search
        });
        const results = rows.map(candidateOf).filter(Boolean);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: 'api',
            message: oneLine(error?.message || String(error), 500)
          }
        };
      }
    }
  }
};
