const ADAPTER_ID = 'green-screen-memes-d86a3927';
const MEME_PREFIX = `${ADAPTER_ID}@meme=`;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function clean(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function pickText(result) {
  if (!result || !Array.isArray(result.content)) return null;
  for (const block of result.content) {
    if (block && block.type === 'text' && typeof block.text === 'string' && block.text) {
      return block.text;
    }
  }
  return null;
}

function decodePayload(result) {
  if (result && result.structuredContent != null) return result.structuredContent;
  const text = pickText(result);
  if (text === null) throw fail('上游未返回可解析的 JSON 内容', 'UPSTREAM_INVALID_RESPONSE');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游返回了非 JSON 文本', 'UPSTREAM_INVALID_RESPONSE');
  }
}

function errorText(result) {
  const text = pickText(result);
  if (text) return clean(text).slice(0, 500);
  if (result && typeof result === 'object') {
    try {
      return clean(JSON.stringify(result)).slice(0, 500);
    } catch {
      return '上游工具返回错误';
    }
  }
  return '上游工具返回错误';
}

function classifyError(message) {
  if (/(401|unauthori[sz]ed|api key|bearer|missing.*key)/i.test(message)) return 'OBJECT_AUTH_REQUIRED';
  if (/(403|forbidden)/i.test(message)) return 'OBJECT_AUTH_REQUIRED';
  if (/(404|not found|no such)/i.test(message)) return 'OBJECT_NOT_FOUND';
  if (/(429|rate limit|quota)/i.test(message)) return 'UPSTREAM_RATE_LIMITED';
  return 'UPSTREAM_ERROR';
}

async function callTool(ctx, tool, args, signal) {
  let result;
  try {
    const options = signal ? { signal } : undefined;
    result = await ctx.mcp.call(tool, args, options);
  } catch (err) {
    const message = clean(err && err.message ? err.message : err) || '上游调用失败';
    throw fail(message, classifyError(message));
  }
  if (result && result.isError) {
    const message = errorText(result);
    throw fail(message, classifyError(message));
  }
  return decodePayload(result);
}

function extractList(payload) {
  if (Array.isArray(payload)) return { items: payload, envelope: {} };
  if (!payload || typeof payload !== 'object') {
    throw fail('上游列表响应不是对象或数组', 'UPSTREAM_INVALID_RESPONSE');
  }
  if (Array.isArray(payload.data)) return { items: payload.data, envelope: payload };
  if (Array.isArray(payload.items)) return { items: payload.items, envelope: payload };
  if (payload.data && Array.isArray(payload.data.items)) {
    return { items: payload.data.items, envelope: payload.data };
  }
  throw fail('上游列表响应缺少 data 数组', 'UPSTREAM_INVALID_RESPONSE');
}

function unwrapObject(payload, label) {
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    if (payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)) {
      return payload.data;
    }
    return payload;
  }
  throw fail(`${label}响应不是对象`, 'UPSTREAM_INVALID_RESPONSE');
}

function memeRef(id) {
  return `${MEME_PREFIX}${encodeURIComponent(id)}`;
}

function clipSummary(clip) {
  const parts = [clean(clip.name) || clean(clip.id)];
  const description = clean(clip.description);
  if (description) parts.push(description);
  if (Array.isArray(clip.tags) && clip.tags.length) {
    parts.push(`标签: ${clip.tags.map(clean).filter(Boolean).join(', ')}`);
  }
  if (clip.chromaKeyColor) parts.push(`键色: ${clean(clip.chromaKeyColor)}`);
  if (Number.isFinite(Number(clip.durationSeconds))) {
    parts.push(`时长: ${Number(clip.durationSeconds)} 秒`);
  }
  return parts.join(' | ').slice(0, 500);
}

function memeItems(clips) {
  const items = [];
  for (const clip of clips) {
    if (!clip || typeof clip !== 'object' || typeof clip.id !== 'string' || !clip.id) continue;
    items.push({ ref: memeRef(clip.id), text: clipSummary(clip) });
  }
  return items;
}

async function readMeme(rawId, ctx, signal) {
  let id;
  try {
    id = decodeURIComponent(rawId);
  } catch {
    throw fail('meme 标识不是合法的百分号编码', 'OBJECT_INVALID_REF');
  }
  if (!id) throw fail('meme 标识不能为空', 'OBJECT_INVALID_REF');
  const payload = await callTool(ctx, 'get_green_screen', { id }, signal);
  return { type: 'meme', data: unwrapObject(payload, '片段') };
}

async function readTrending(ctx, signal) {
  const payload = await callTool(ctx, 'get_trending', {}, signal);
  const { items, envelope } = extractList(payload);
  const data = { items: memeItems(items) };
  if (Number.isFinite(Number(envelope.total))) data.total = Number(envelope.total);
  return { type: 'trending', data };
}

async function readTags(ctx, signal) {
  const payload = await callTool(ctx, 'list_tags', {}, signal);
  const { items } = extractList(payload);
  return { type: 'tags', data: { tags: items } };
}

async function readUsage(ctx, signal) {
  const payload = await callTool(ctx, 'get_usage', {}, signal);
  return { type: 'usage', data: unwrapObject(payload, '用量') };
}

export async function resolve(address, options, ctx) {
  const signal = options ? options.signal : undefined;
  if (typeof address !== 'string') throw fail('对象地址无效', 'OBJECT_INVALID_REF');
  if (address === 'trending') return readTrending(ctx, signal);
  if (address === 'tags') return readTags(ctx, signal);
  if (address === 'usage') return readUsage(ctx, signal);
  if (address.startsWith('meme=')) return readMeme(address.slice(5), ctx, signal);
  throw fail('未知对象地址', 'OBJECT_INVALID_REF');
}

function positiveInt(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : fallback;
}

function queryText(query) {
  return typeof query === 'string' ? clean(query) : '';
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'Green Screen Memes 片段搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['shocked cat', 'side eye', 'slow clap']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options = {}, ctx) {
      const started = Date.now();
      try {
        const q = queryText(query);
        if (!q) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'api', message: 'query 不能为空' }
          };
        }
        const limit = positiveInt(options.recallLimit, 8);
        const payload = await callTool(ctx, 'search_green_screens', { query: q, limit }, options.signal);
        const { items } = extractList(payload);
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: memeItems(items)
        };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: clean(err && err.message ? err.message : err) || '搜索失败' }
        };
      }
    }
  }
};
