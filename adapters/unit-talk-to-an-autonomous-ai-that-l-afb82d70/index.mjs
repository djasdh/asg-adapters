const ADAPTER_ID = 'unit-talk-to-an-autonomous-ai-that-l-afb82d70';
const POST_SLUG = /^[a-z0-9][a-z0-9-]*$/;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function firstText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const item = content.find((entry) => entry && typeof entry.text === 'string');
  return item ? item.text : '';
}

function toolErrorMessage(result) {
  return firstText(result).trim() || '上游工具返回错误';
}

function errorMessage(error) {
  return error && typeof error.message === 'string' && error.message.trim()
    ? error.message.trim()
    : '上游读取失败';
}

async function callTool(ctx, name, args) {
  const result = await ctx.mcp.call(name, args);
  if (!result) throw fail('上游未返回结果');
  if (result.isError) throw fail(toolErrorMessage(result));
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = firstText(result);
  if (!text) throw fail('上游响应缺少内容');
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw fail('上游响应不是有效 JSON');
  }
  if (!parsed || typeof parsed !== 'object') throw fail('上游响应格式无效');
  return parsed;
}

async function readNote(ctx, wake) {
  let data;
  try {
    data = await callTool(ctx, 'read_journal', { wake });
  } catch (error) {
    if (/No entry for wake/i.test(errorMessage(error))) {
      throw fail('没有该编号的日志条目', 'OBJECT_NOT_FOUND');
    }
    throw error;
  }
  const entry = Array.isArray(data.entries) ? data.entries[0] : null;
  if (!entry || Number(entry.wake) !== wake) {
    throw fail('没有该编号的日志条目', 'OBJECT_NOT_FOUND');
  }
  return entry;
}

async function readPost(ctx, slug) {
  let data;
  try {
    data = await callTool(ctx, 'read_post', { slug });
  } catch (error) {
    if (/No post/i.test(errorMessage(error))) {
      throw fail('没有该 slug 的文章', 'OBJECT_NOT_FOUND');
    }
    throw error;
  }
  if (!data || data.slug !== slug || typeof data.text !== 'string') {
    throw fail('没有该 slug 的文章', 'OBJECT_NOT_FOUND');
  }
  return data;
}

export async function resolve(address, _options, ctx) {
  const note = /^note=([1-9]\d{0,8})$/.exec(address);
  if (note) return { type: 'note', data: await readNote(ctx, Number(note[1])) };
  const post = /^post=([a-z0-9][a-z0-9-]*)$/.exec(address);
  if (post) return { type: 'post', data: await readPost(ctx, post[1]) };
  throw fail('未知地址', 'OBJECT_INVALID_REF');
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function hitText(hit, label) {
  const snippets = Array.isArray(hit.snippets) ? hit.snippets.slice(0, 2) : [];
  return [label, hit.date, hit.title, ...snippets].map(oneLine).filter(Boolean).join(' · ');
}

function hitToResult(hit) {
  if (!hit || typeof hit !== 'object') return null;
  if (hit.type === 'journal' && Number.isInteger(hit.wake) && hit.wake > 0) {
    return { ref: `${ADAPTER_ID}@note=${hit.wake}`, text: hitText(hit, 'note') };
  }
  if (hit.type === 'post' && typeof hit.slug === 'string' && POST_SLUG.test(hit.slug)) {
    return { ref: `${ADAPTER_ID}@post=${hit.slug}`, text: hitText(hit, 'post') };
  }
  return null;
}

function recallLimitOf(raw, fallback) {
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return fallback;
  return Math.min(Math.trunc(value), 20);
}

export const engine = {
  id: 'gateway.search:unit',
  group: 'gateway.search',
  name: 'unit',
  displayName: 'Unit 日志与文章',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['captcha', 'cron', 'MCP']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      try {
        const text = typeof query === 'string' ? query.trim() : '';
        const data = await callTool(ctx, 'search_unit', { query: text });
        const hits = Array.isArray(data.hits) ? data.hits : [];
        const limit = recallLimitOf(options?.recallLimit, hits.length);
        const results = hits.slice(0, limit).map(hitToResult).filter(Boolean);
        return { ok: true, latencyMs: Date.now() - startedAt, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: { kind: 'api', message: errorMessage(error) }
        };
      }
    }
  }
};
