const SOURCE = 'krelve_google_news_search';
const ITEM_KEYS = ['articles', 'results', 'items', 'news', 'headlines', 'entries'];

function asText(value) {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

function oneLine(parts) {
  return parts.map(asText).filter(Boolean).join(' | ').replace(/\s+/g, ' ').trim();
}

function firstText(item, keys) {
  for (const key of keys) {
    const value = asText(item?.[key]);
    if (value) return value;
  }
  return '';
}

function sourceName(item) {
  const source = item?.source ?? item?.publisher ?? item?.source_name;
  if (typeof source === 'string') return source;
  return asText(source?.name ?? source?.title);
}

function linkOf(item) {
  return firstText(item, ['link', 'url', 'google_news_url', 'publisher_url', 'href', 'article_url']);
}

function contentText(resp) {
  const matched = resp.content?.find?.((entry) => entry?.type === 'text' && typeof entry.text === 'string')?.text;
  return matched ?? resp.content?.[0]?.text ?? '';
}

function extractPayload(resp) {
  if (!resp) throw new Error('上游无响应');
  if (resp.isError) throw new Error(oneLine([contentText(resp) || '上游工具返回错误']));
  if (resp.structuredContent != null) return resp.structuredContent;
  const text = contentText(resp);
  if (!text.trim()) throw new Error('上游响应为空');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游响应不是 JSON');
  }
}

function listFrom(holder) {
  if (Array.isArray(holder)) return holder;
  if (!holder || typeof holder !== 'object') return null;
  for (const key of ITEM_KEYS) {
    if (Array.isArray(holder[key])) return holder[key];
  }
  return null;
}

function findArray(payload) {
  const holders = [payload, payload?.data, payload?.result, payload?.response];
  for (const holder of holders) {
    const list = listFrom(holder);
    if (list) return list;
  }
  return [];
}

function toResult(item) {
  if (!item || typeof item !== 'object') return null;
  const title = firstText(item, ['title', 'headline', 'name']);
  const link = linkOf(item);
  const source = sourceName(item);
  const published = firstText(item, ['published', 'published_at', 'publishedAt', 'pubDate', 'date', 'publishedDate']);
  const snippet = firstText(item, ['snippet', 'description', 'summary', 'content']);
  const text = oneLine([title, source, published, snippet, link]);
  if (!link || !/^https?:\/\//i.test(link)) return null;
  return { ref: link, text };
}

function describeError(err) {
  const message = err && typeof err.message === 'string' && err.message ? err.message : String(err);
  return oneLine([message]).slice(0, 500) || '未知上游错误';
}

async function search(query, options, ctx) {
  const startedAt = Date.now();
  try {
    const keyword = asText(query).trim();
    if (!keyword) {
      return { ok: false, latencyMs: Date.now() - startedAt, error: { kind: 'api', message: '查询词不能为空' } };
    }
    const resp = await ctx.mcp.call(SOURCE, { query: keyword });
    const items = findArray(extractPayload(resp));
    const limit = Math.max(1, Math.trunc(Number(options?.recallLimit) || 10));
    const results = items.slice(0, limit).map(toResult).filter(Boolean);
    return { ok: true, latencyMs: Date.now() - startedAt, results };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: { kind: 'api', message: describeError(err) }
    };
  }
}

export const engine = {
  id: 'gateway.search:krelve-google-news-real-time-a7a0663c',
  group: 'gateway.search',
  name: 'krelve-google-news-real-time-a7a0663c',
  displayName: 'Krelve Google News 实时搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['NVIDIA AI', 'Google News technology', '气候变化 最新消息']
    }
  ],
  runtime: {
    kind: 'search',
    search
  }
};

export async function resolve() {
  throw Object.assign(new Error('该适配器仅提供新闻搜索，没有可读取的对象'), {
    code: 'OBJECT_INVALID_REF'
  });
}
