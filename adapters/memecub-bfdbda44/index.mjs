const SEARCH_TOOL = 'memecub_search_memes';
const CATEGORY_TOOL = 'memecub_list_categories';
const DEFAULT_LIMIT = 10;
const MAX_TEXT = 600;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parsePayload(result) {
  if (!result || result.isError) {
    throw fail('上游读取失败', 'OBJECT_API_ERROR');
  }
  if (result.structuredContent !== null && result.structuredContent !== undefined) {
    return result.structuredContent;
  }
  const part = Array.isArray(result.content)
    ? result.content.find((item) => item && item.type === 'text')
    : null;
  const text = part && typeof part.text === 'string' ? part.text.trim() : '';
  if (!text) throw fail('上游未返回可解析数据', 'OBJECT_BAD_RESPONSE');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游文本响应不是 JSON', 'OBJECT_BAD_RESPONSE');
  }
}

async function callJson(ctx, tool, args) {
  const result = await ctx.mcp.call(tool, args);
  return parsePayload(result);
}

function extractList(payload) {
  if (Array.isArray(payload)) return payload;
  if (!isRecord(payload)) return null;
  for (const key of ['results', 'memes', 'items', 'data']) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  return null;
}

function fieldText(value) {
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (Array.isArray(value)) {
    return value.map(fieldText).filter(Boolean).join(' ');
  }
  return '';
}

function describe(item) {
  const parts = [];
  const keys = ['title', 'name', 'description', 'caption', 'alt', 'tags', 'url', 'pageUrl', 'sourceUrl'];
  for (const key of keys) {
    const text = fieldText(item[key]);
    if (text) parts.push(text);
  }
  let text = [...new Set(parts)].join(' · ');
  if (!text) {
    try {
      text = JSON.stringify(item);
    } catch {
      text = '';
    }
  }
  if (!text) text = '表情包结果';
  return text.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
}

function decodeQuery(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw fail('表情包地址中的查询词编码无效', 'OBJECT_INVALID_REF');
  }
}

function recallLimit(options) {
  const value = options && options.recallLimit;
  return Number.isInteger(value) && value > 0 ? value : DEFAULT_LIMIT;
}

async function searchItems(ctx, query) {
  const payload = await callJson(ctx, SEARCH_TOOL, { query });
  const items = extractList(payload);
  if (!items) throw fail('搜索响应中未找到结果列表', 'OBJECT_BAD_RESPONSE');
  return items.filter(isRecord);
}

export async function resolve(address, { signal, version }, ctx) {
  if (address === 'categories=all') {
    const data = await callJson(ctx, CATEGORY_TOOL, {});
    if (data === null || data === undefined) {
      throw fail('分类响应为空', 'OBJECT_BAD_RESPONSE');
    }
    return { type: 'category', data };
  }

  const match = /^meme=(.+)\/(\d+)$/.exec(address);
  if (!match) throw fail('未知的 memecub 地址', 'OBJECT_INVALID_REF');

  const query = decodeQuery(match[1]).trim();
  const rank = Number(match[2]);
  if (!query || !Number.isSafeInteger(rank) || rank < 1) {
    throw fail('表情包地址中的查询词或名次无效', 'OBJECT_INVALID_REF');
  }

  const items = await searchItems(ctx, query);
  const item = items[rank - 1];
  if (!item) throw fail(`查询“${query}”中没有第 ${rank} 个表情包`, 'OBJECT_NOT_FOUND');
  return { type: 'meme', data: item };
}

export const engine = {
  id: 'gateway.search:memecub-bfdbda44',
  group: 'gateway.search',
  name: 'memecub',
  displayName: 'memecub 表情包搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['facepalm', '无语', '摸鱼', 'this is fine']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = String(query ?? '').trim();
        if (!q) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'invalid', message: '查询词不能为空' }
          };
        }
        const items = await searchItems(ctx, q);
        const encoded = encodeURIComponent(q);
        const results = items.slice(0, recallLimit(options)).map((item, index) => ({
          ref: `memecub-bfdbda44@meme=${encoded}/${index + 1}`,
          text: describe(item)
        }));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || 'memecub 搜索失败' }
        };
      }
    }
  }
};
