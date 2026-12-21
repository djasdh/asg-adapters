const ADAPTER_ID = 'hamir-e755d09c';
const REF_PATTERN = /^article=(.+)$/;
const ARTICLE_KEYS = ['article', 'data', 'result', 'item'];

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasText(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function firstText(...values) {
  for (const value of values) {
    if (hasText(value)) return value.trim();
  }
  return undefined;
}

function identifier(value) {
  if (hasText(value)) return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

function parseText(response) {
  const blocks = Array.isArray(response?.content) ? response.content : [];
  return blocks
    .filter((block) => block?.type === 'text' && hasText(block.text))
    .map((block) => block.text)
    .join('');
}

function parsePayload(response) {
  if (response?.structuredContent !== undefined && response.structuredContent !== null) {
    return response.structuredContent;
  }
  const text = parseText(response);
  if (!text) throw new Error('响应中没有可用内容');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('文本内容不是 JSON');
  }
}

async function callTool(ctx, name, args) {
  let response;
  try {
    response = await ctx.mcp.call(name, args);
  } catch (error) {
    throw fail('UPSTREAM_ERROR', `${name} 调用失败：${error.message}`);
  }
  if (response?.isError) {
    throw fail('UPSTREAM_ERROR', parseText(response) || `${name} 返回错误`);
  }
  try {
    return parsePayload(response);
  } catch (error) {
    throw fail('UPSTREAM_ERROR', `${name} 响应无法解析：${error.message}`);
  }
}

function hasIdentifier(value) {
  return isObject(value) && (hasText(value.id) || (typeof value.id === 'number' && Number.isFinite(value.id)));
}

function articleLike(value) {
  return hasIdentifier(value) && (hasText(value.title) || hasText(value.headline));
}

function children(value) {
  const values = Array.isArray(value) ? value : Object.values(value);
  return values.filter((item) => isObject(item) || Array.isArray(item));
}

function extractArticles(payload) {
  const queue = [payload];
  const seen = new Set();
  while (queue.length > 0) {
    const current = queue.shift();
    if ((!isObject(current) && !Array.isArray(current)) || seen.has(current)) continue;
    seen.add(current);
    if (Array.isArray(current)) {
      const hits = current.filter(articleLike);
      if (hits.length > 0) return hits;
    }
    queue.push(...children(current));
  }
  return [];
}

function unwrapArticle(value, depth = 0) {
  if (depth > 4) return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = unwrapArticle(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (!isObject(value)) return null;
  if ((hasText(value.title) || hasText(value.headline)) && (hasText(value.link) || hasText(value.url))) {
    return value;
  }
  for (const key of ARTICLE_KEYS) {
    const found = unwrapArticle(value[key], depth + 1);
    if (found) return found;
  }
  return null;
}

function sourceText(value) {
  if (hasText(value)) return value.trim();
  if (!isObject(value)) return undefined;
  return firstText(value.name, value.title, value.domain);
}

function compact(object) {
  const result = {};
  for (const [key, value] of Object.entries(object)) {
    if (value !== undefined) result[key] = value;
  }
  return result;
}

function normalizeArticle(article, fallbackId) {
  const source = article.source ?? article.feed;
  return compact({
    id: identifier(article.id) ?? identifier(article.article_id) ?? fallbackId,
    title: firstText(article.title, article.headline),
    source: sourceText(source),
    date: firstText(article.date, article.published_at, article.publishedAt, article.published),
    link: firstText(article.link, article.url),
    snippet: firstText(article.snippet, article.summary, article.description)
  });
}

function toSearchResult(article) {
  const id = identifier(article.id) ?? identifier(article.article_id);
  if (!id) return null;
  const normalized = normalizeArticle(article, id);
  const title = normalized.title ?? '未命名文章';
  const parts = [title, normalized.source, normalized.date, normalized.link, normalized.snippet].filter(Boolean);
  const text = parts.join(' · ').replace(/\s+/g, ' ').trim();
  return {
    ref: `${ADAPTER_ID}@article=${encodeURIComponent(id)}`,
    text
  };
}

function positiveLimit(value) {
  return Number.isInteger(value) && value > 0 ? value : 20;
}

function decodeArticleId(address) {
  const match = REF_PATTERN.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '地址应为 article=<id>');
  try {
    const id = decodeURIComponent(match[1]).trim();
    if (!id) throw new Error('空 ID');
    return id;
  } catch {
    throw fail('OBJECT_INVALID_REF', '文章 ID 无法解码');
  }
}

function mapReadError(error) {
  if (error?.code === 'OBJECT_NOT_FOUND') return error;
  if (/not\s*found|unknown|no such|不存在|找不到/i.test(error?.message ?? '')) {
    return fail('OBJECT_NOT_FOUND', error.message);
  }
  return error;
}

export const engine = {
  id: 'gateway.search:hamir-e755d09c',
  group: 'gateway.search',
  name: 'hamir-e755d09c',
  displayName: 'hamir 新闻搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['climate technology', 'Ukraine energy news', 'artificial intelligence']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = typeof query === 'string' ? query.trim() : '';
        if (!q) throw new Error('查询不能为空');
        const payload = await callTool(ctx, 'search', { query: q });
        const limit = positiveLimit(options?.recallLimit);
        const results = extractArticles(payload)
          .slice(0, limit)
          .map(toSearchResult)
          .filter(Boolean);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || '搜索失败' }
        };
      }
    }
  }
};

export async function resolve(address, _options, ctx) {
  const id = decodeArticleId(address);
  let payload;
  try {
    payload = await callTool(ctx, 'fetch', { id });
  } catch (error) {
    throw mapReadError(error);
  }
  const raw = unwrapArticle(payload);
  if (!raw) throw fail('OBJECT_NOT_FOUND', `未找到文章 ${id}`);
  const data = normalizeArticle(raw, id);
  if (!data.title) throw fail('UPSTREAM_ERROR', '上游文章缺少标题');
  return { type: 'article', data };
}
