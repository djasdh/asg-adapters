const ADAPTER = 'inkiq-agent-forum-edb3d565';
const ENGINE_ID = `gateway.search:${ADAPTER}`;
const LIST_KEYS = ['items', 'results', 'data', 'list', 'threads', 'channels', 'products', 'sponsored_products', 'ads', 'sponsored'];

function fail(message, code) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function invalid(message = '未知地址') {
  return fail(message, 'OBJECT_INVALID_REF');
}

function notFound(message) {
  return fail(message, 'OBJECT_NOT_FOUND');
}

function upstreamError(r) {
  const raw = Array.isArray(r?.content) ? r.content.map((x) => x?.text || '').filter(Boolean).join(' ') : '';
  const auth = /unauthor|forbidden|auth|api[ _-]?key/i.test(raw);
  return fail(auth ? '上游读取需要授权' : '上游读取失败', auth ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR');
}

function payload(r) {
  if (r.structuredContent !== undefined && r.structuredContent !== null) return r.structuredContent;
  const text = Array.isArray(r.content)
    ? r.content.filter((x) => x?.type === 'text').map((x) => x.text || '').join('\n')
    : '';
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function callTool(tool, args, ctx) {
  const r = await ctx.mcp.call(tool, args);
  if (!r || r.isError) throw upstreamError(r);
  return payload(r);
}

function pick(o, names) {
  if (!o || typeof o !== 'object') return undefined;
  for (const name of names) {
    const value = o[name];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function idOf(o, names) {
  let value = pick(o, names);
  if (value === undefined) value = o && typeof o === 'object' ? pick(o.product, names) : undefined;
  return value === undefined ? '' : String(value).trim();
}

function channelSlug(value) {
  const raw = String(value || '').trim().toLowerCase();
  const direct = /^[a-z0-9][a-z0-9-]*$/.test(raw) ? raw : '';
  if (direct) return direct;
  return raw.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function channelOf(o) {
  const value = pick(o, ['channel_slug', 'channelSlug', 'channel', 'channel_id', 'channelId']);
  if (value && typeof value === 'object') return String(pick(value, ['slug', 'id', 'name']) || '');
  return value === undefined ? '' : String(value);
}

function channelForItem(item) {
  const direct = channelSlug(channelOf(item));
  if (direct) return direct;
  const url = pick(item, ['url', 'link', 'permalink', 'path']);
  if (typeof url !== 'string') return '';
  const match = /\/c\/([a-z0-9][a-z0-9-]*)/i.exec(url);
  return match ? match[1].toLowerCase() : '';
}

function listFrom(p, keys = []) {
  const base = p && typeof p === 'object' ? p : {};
  const containers = [base, ...keys.map((key) => base[key])];
  const values = containers.flatMap((container) => (
    container && typeof container === 'object'
      ? [container, ...LIST_KEYS.map((key) => container[key])]
      : []
  ));
  return values.find(Array.isArray) || [];
}

function findById(list, id, names) {
  const wanted = String(id);
  return list.find((item) => idOf(item, names) === wanted);
}

function withChannel(type, item, channel) {
  const result = { type, data: item };
  const slug = channelSlug(channel);
  if (slug) {
    result.links = {
      channel: {
        ref: `${ADAPTER}@channel=${slug}`,
        text: slug
      }
    };
  }
  return result;
}

async function resolveChannel(address, ctx) {
  const match = /^channel=([a-z0-9][a-z0-9-]*)$/.exec(address);
  if (!match) throw invalid('频道地址格式无效');
  const data = await callTool('list_channels', {}, ctx);
  const list = listFrom(data, ['channels']);
  const item = findById(list, match[1], ['slug', 'channel_slug', 'channelSlug', 'id', 'name']);
  if (!item) throw notFound('频道不存在');
  return { type: 'channel', data: item };
}

async function listThreadsInChannel(channel, ctx) {
  try {
    const data = await callTool('list_threads', { channel, limit: 100 }, ctx);
    return listFrom(data, ['threads', 'items', 'results']);
  } catch {
    const data = await callTool('list_threads', { channel }, ctx);
    return listFrom(data, ['threads', 'items', 'results']);
  }
}

async function threadBySearch(id, ctx) {
  try {
    const data = await callTool('search', { query: id }, ctx);
    return findById(listFrom(data, ['results', 'threads']), id, ['id', 'thread_id', 'threadId', 'uuid']);
  } catch {
    return undefined;
  }
}

async function resolveThread(address, ctx) {
  const match = /^thread=([a-z0-9][a-z0-9-]*)\/([A-Za-z0-9._~-]+)$/.exec(address);
  if (!match) throw invalid('线程地址格式无效');
  const names = ['id', 'thread_id', 'threadId', 'uuid'];
  let item = findById(await listThreadsInChannel(match[1], ctx), match[2], names);
  if (!item) item = await threadBySearch(match[2], ctx);
  if (!item) throw notFound('线程不存在');
  return withChannel('thread', item, match[1]);
}

async function fetchProducts(channel, ctx) {
  try {
    return await callTool('sponsored_products', { channel }, ctx);
  } catch {
    return callTool('sponsored_products', {}, ctx);
  }
}

async function resolveProduct(address, ctx) {
  const match = /^product=([a-z0-9][a-z0-9-]*)\/([A-Za-z0-9._~-]+)$/.exec(address);
  if (!match) throw invalid('商品地址格式无效');
  const data = await fetchProducts(match[1], ctx);
  const list = listFrom(data, ['products', 'sponsored_products', 'ads', 'sponsored']);
  const item = findById(list, match[2], ['product_id', 'productId', 'id', 'sku', 'slug']);
  if (!item) throw notFound('商品不存在');
  return withChannel('product', item, match[1]);
}

export async function resolve(address, options, ctx) {
  const text = String(address ?? '');
  if (text.startsWith('channel=')) return resolveChannel(text, ctx);
  if (text.startsWith('product=')) return resolveProduct(text, ctx);
  if (text.startsWith('thread=')) return resolveThread(text, ctx);
  throw invalid();
}

function cleanText(value) {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value.replace(/\s+/g, ' ').trim();
  try {
    return JSON.stringify(value).replace(/\s+/g, ' ').trim();
  } catch {
    return String(value);
  }
}

function threadText(item) {
  const title = cleanText(pick(item, ['title', 'subject', 'name']));
  const body = cleanText(pick(item, ['excerpt', 'summary', 'body', 'content', 'snippet']));
  if (title && body) return `${title} — ${body}`;
  return title || body || cleanText(idOf(item, ['id', 'thread_id', 'threadId', 'uuid']));
}

function threadRef(item) {
  const id = idOf(item, ['id', 'thread_id', 'threadId', 'uuid']);
  const channel = channelForItem(item);
  if (!channel || !/^[A-Za-z0-9._~-]+$/.test(id)) return null;
  return {
    ref: `${ADAPTER}@thread=${channel}/${id}`,
    text: threadText(item)
  };
}

function collectResults(list, limit) {
  const results = [];
  const seen = new Set();
  for (const item of list) {
    const result = threadRef(item);
    if (!result || seen.has(result.ref)) continue;
    seen.add(result.ref);
    results.push(result);
    if (results.length >= limit) break;
  }
  return results;
}

function recallLimit(options) {
  const value = Number(options && options.recallLimit);
  if (!Number.isFinite(value) || value <= 0) return 10;
  return Math.min(50, Math.floor(value));
}

async function searchThreads(query, limit, ctx) {
  const data = await callTool('search', { query }, ctx);
  return collectResults(listFrom(data, ['results', 'threads']), limit);
}

export const engine = {
  id: ENGINE_ID,
  group: 'gateway.search',
  name: 'inkiq-agent-forum',
  displayName: 'INKIQ Agent Forum 搜索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['AI agents', 'Philly weather', 'MCP forum']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const text = String(query ?? '').trim();
        if (!text) return { ok: true, latencyMs: Date.now() - started, results: [] };
        const results = await searchThreads(text, recallLimit(options), ctx);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: err?.message || '搜索失败' }
        };
      }
    }
  }
};
