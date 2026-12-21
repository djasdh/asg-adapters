const ADAPTER_ID = 'keg-real-time-global-news-entity-sea-c95ef5d3';
const TOOL_NAME = 'search_news';
const REF_PREFIX = `${ADAPTER_ID}@`;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function decodeQuery(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw fail('文章地址中的查询词编码无效', 'OBJECT_INVALID_REF');
  }
}

function parseAddress(address) {
  const match = /^article=query=([^&]+)&rank=(\d+)$/.exec(String(address ?? ''));
  if (!match) throw fail('未知的文章地址', 'OBJECT_INVALID_REF');
  const query = decodeQuery(match[1]).trim();
  const rank = Number(match[2]);
  if (!query || !Number.isSafeInteger(rank) || rank < 1) {
    throw fail('未知的文章地址', 'OBJECT_INVALID_REF');
  }
  return { query, rank };
}

function makeAddress(query, rank) {
  return `article=query=${encodeURIComponent(query)}&rank=${rank}`;
}

function errorText(result) {
  const parts = Array.isArray(result?.content)
    ? result.content.map((part) => part?.text).filter((text) => typeof text === 'string' && text.trim())
    : [];
  return parts.join(' ') || '上游返回错误';
}

function parsePayload(result) {
  if (result?.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = Array.isArray(result?.content)
    ? result.content.find((part) => typeof part?.text === 'string')?.text
    : undefined;
  if (!text) throw fail('上游响应为空');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游响应不是 JSON');
  }
}

function extractItems(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') throw fail('上游响应格式异常');
  const candidates = ['results', 'articles', 'items', 'news', 'documents', 'data', 'result', 'response'];
  for (const key of candidates) {
    const value = payload[key];
    if (Array.isArray(value)) return value;
    if (value && typeof value === 'object') {
      for (const inner of candidates) {
        if (Array.isArray(value[inner])) return value[inner];
      }
    }
  }
  throw fail('上游响应中未找到文章列表');
}

function pickField(item, keys) {
  for (const key of keys) {
    const value = item?.[key];
    if (typeof value === 'string' && value.trim()) return value;
  }
  return '';
}

function articleText(item) {
  const title = oneLine(pickField(item, ['title', 'headline', 'name']));
  const body = oneLine(pickField(item, ['description', 'summary', 'snippet', 'content', 'excerpt']));
  const url = oneLine(pickField(item, ['url', 'link', 'canonicalUrl']));
  const text = [title, body, url].filter(Boolean).join(' — ');
  return (text || oneLine(JSON.stringify(item))).slice(0, 1000);
}

async function callSearch(ctx, query, limit) {
  const result = await ctx.mcp.call(TOOL_NAME, { query, limit });
  if (result?.isError) {
    const message = errorText(result);
    if (/auth|401|402|api.?key|unauthor|payment|credit/i.test(message)) {
      throw fail(`上游需要凭据或额度：${message}`, 'OBJECT_AUTH_REQUIRED');
    }
    throw fail(`上游搜索失败：${message}`);
  }
  return parsePayload(result);
}

export async function resolve(address, _options, ctx) {
  const { query, rank } = parseAddress(address);
  const limit = Math.min(MAX_LIMIT, Math.max(rank, DEFAULT_LIMIT));
  const payload = await callSearch(ctx, query, limit);
  const items = extractItems(payload);
  const item = items[rank - 1];
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    throw fail('该查询下没有对应排名的文章', 'OBJECT_NOT_FOUND');
  }
  return { type: 'article', data: item };
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: 'keg-news-pulse',
  displayName: 'API Keg 实时新闻搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['climate change', 'artificial intelligence funding', 'central bank interest rates']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const normalized = oneLine(query);
        if (!normalized) {
          return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message: '查询词不能为空' } };
        }
        const requested = Number(options?.recallLimit);
        const limit = Math.min(MAX_LIMIT, Math.max(1, Number.isFinite(requested) ? requested : DEFAULT_LIMIT));
        const payload = await callSearch(ctx, normalized, limit);
        const results = extractItems(payload).slice(0, limit).map((item, index) => ({
          ref: REF_PREFIX + makeAddress(normalized, index + 1),
          text: articleText(item)
        }));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: oneLine(error?.message || '上游搜索失败') }
        };
      }
    }
  }
};
