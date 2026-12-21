const ENGINE_ID = 'gateway.search:apinoa-90839992';

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function isObj(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function oneLine(value, max = 800) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function clamp(value, fallback, max) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return fallback;
  return Math.min(Math.trunc(number), max);
}

function parseMaybe(value) {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function unwrap(value) {
  let current = value;
  for (let i = 0; i < 4; i += 1) {
    current = parseMaybe(current);
    if (!isObj(current)) break;
    if (current.__apinoaAdapter === true) return current.value;
    if (!('result' in current)) break;
    current = current.result;
  }
  return current;
}

function mcpText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .map((part) => (part?.type === 'text' ? part.text : ''))
    .filter(Boolean)
    .join('\n');
}

function payload(result) {
  if (result?.structuredContent !== undefined) return result.structuredContent;
  return mcpText(result);
}

function itemsOf(value) {
  if (Array.isArray(value)) return value;
  if (!isObj(value)) return [];
  if (Array.isArray(value.items)) return value.items;
  const data = value.data;
  if (Array.isArray(data)) return data;
  if (isObj(data) && Array.isArray(data.items)) return data.items;
  return [];
}

async function runValue(ctx, code) {
  const result = await ctx.mcp.call('apinoa_execute', { code });
  if (result?.isError) {
    const message = mcpText(result) || 'apinoa 调用失败';
    if (/api[\s_-]*key|unauthori[sz]ed|forbidden|oauth|\b401\b|\b403\b/i.test(message)) {
      fail('OBJECT_AUTH_REQUIRED', 'apinoa 需要有效的 API Key');
    }
    fail('OBJECT_UPSTREAM_ERROR', message);
  }
  return unwrap(payload(result));
}

function listCode(call, value, limit, arg = 'query') {
  return `const page = await ${call}({ ${arg}: ${JSON.stringify(value)}, limit: ${limit} });
return { __apinoaAdapter: true, value: page };`;
}

async function resolveProduct(rest, ctx) {
  const match = /^amazon:([^:]+):(\d+)$/.exec(rest);
  if (!match) fail('OBJECT_INVALID_REF', '商品引用格式无效');
  const query = decodeURIComponent(match[1]);
  const rank = Number(match[2]);
  if (rank < 1 || rank > 100) fail('OBJECT_INVALID_REF', '商品结果序号必须在 1 到 100 之间');
  const value = await runValue(ctx, listCode('apinoa.amazon.products', query, Math.max(rank, 10)));
  const item = itemsOf(value)[rank - 1];
  if (!item) fail('OBJECT_NOT_FOUND', '未找到该商品记录');
  return { type: 'product', data: item };
}

async function resolvePost(rest, ctx) {
  const match = /^tiktok:([A-Za-z0-9._]+):(\d+)$/.exec(rest);
  if (!match) fail('OBJECT_INVALID_REF', '帖子引用格式无效');
  const username = match[1];
  const rank = Number(match[2]);
  if (rank < 1 || rank > 100) fail('OBJECT_INVALID_REF', '帖子序号必须在 1 到 100 之间');
  const limit = Math.min(100, Math.max(rank, 30));
  const value = await runValue(ctx, listCode('apinoa.tiktok.posts', username, limit, 'username'));
  const item = itemsOf(value)[rank - 1];
  if (!item) fail('OBJECT_NOT_FOUND', '未找到该帖子');
  return { type: 'post', data: item };
}

async function resolveSearchResult(rest, ctx) {
  const match = /^google:([^:]+):(\d+)$/.exec(rest);
  if (!match) fail('OBJECT_INVALID_REF', '搜索结果引用格式无效');
  const query = decodeURIComponent(match[1]);
  const rank = Number(match[2]);
  if (rank < 1 || rank > 100) fail('OBJECT_INVALID_REF', '搜索结果序号必须在 1 到 100 之间');
  const value = await runValue(ctx, listCode('apinoa.google.search', query, Math.max(rank, 10)));
  const item = itemsOf(value)[rank - 1];
  if (!item) fail('OBJECT_NOT_FOUND', '未找到该搜索结果');
  return { type: 'search-result', data: item };
}

async function resolveAnswer(rest, ctx) {
  const match = /^chatgpt:([^:]+)$/.exec(rest);
  if (!match) fail('OBJECT_INVALID_REF', '回答引用格式无效');
  const prompt = decodeURIComponent(match[1]);
  const code = `const value = await apinoa.chatgpt.answer({ prompt: ${JSON.stringify(prompt)} });
return { __apinoaAdapter: true, value };`;
  const value = await runValue(ctx, code);
  const data = isObj(value) ? value : { answer: value };
  return { type: 'answer', data };
}

const handlers = {
  product: resolveProduct,
  post: resolvePost,
  'search-result': resolveSearchResult,
  answer: resolveAnswer
};

export async function resolve(address, options, ctx) {
  options?.signal?.throwIfAborted?.();
  const match = /^([a-z][a-z-]*)=(.+)$/.exec(address);
  if (!match) fail('OBJECT_INVALID_REF', '未知地址');
  const handler = handlers[match[1]];
  if (!handler) fail('OBJECT_INVALID_REF', '未知对象类型');
  return handler(match[2], ctx);
}

function resultFromItem(item, query, rank) {
  const obj = isObj(item) ? item : {};
  const title = oneLine(obj.title ?? obj.name ?? '', 240);
  const url = oneLine(obj.url ?? obj.link ?? '', 500);
  const snippet = oneLine(obj.snippet ?? obj.description ?? obj.text ?? '', 500);
  if (!title && !url && !snippet) return null;
  return {
    ref: `search-result=google:${encodeURIComponent(query)}:${rank}`,
    text: oneLine([title, url, snippet].filter(Boolean).join(' | '), 800)
  };
}

function failedSearch(started, kind, message) {
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: { kind, message: oneLine(message, 500) }
  };
}

export const engine = {
  id: ENGINE_ID,
  group: 'gateway.search',
  name: 'apinoa',
  displayName: 'apinoa Google 搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['trail running shoes', 'apinoa alternative']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const text = String(query ?? '').trim();
      if (!text) return failedSearch(started, 'api', '查询不能为空');
      try {
        options?.signal?.throwIfAborted?.();
        const limit = clamp(options?.recallLimit, 10, 20);
        const value = await runValue(ctx, listCode('apinoa.google.search', text, limit));
        const results = itemsOf(value)
          .slice(0, limit)
          .map((item, index) => resultFromItem(item, text, index + 1))
          .filter(Boolean);
        if (!results.length) return failedSearch(started, 'api', '上游未返回搜索结果');
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        const kind = error?.code === 'OBJECT_AUTH_REQUIRED' ? 'auth' : 'api';
        return failedSearch(started, kind, error?.message || '搜索失败');
      }
    }
  }
};
