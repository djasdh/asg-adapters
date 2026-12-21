const ID = 'adios-croatian-news-2f4d3bd4';
const SOURCE = {
  latest: 'adios_croatian_news_latest',
  article: 'adios_croatian_news_article',
  search: 'adios_croatian_news_search',
  place: 'adios_croatian_news_place',
};

function fail(message, code, cause) {
  const error = new Error(message);
  if (code) error.code = code;
  if (cause) error.cause = cause;
  return error;
}

function clean(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function resultError(result) {
  const content = result?.content;
  if (Array.isArray(content)) {
    const part = content.find((item) => item && item.type === 'text' && typeof item.text === 'string');
    if (part) return clean(part.text) || '上游工具返回错误';
  }
  return '上游工具返回错误';
}

function payloadFrom(result) {
  if (result?.structuredContent != null) return result.structuredContent;
  const content = result?.content;
  if (Array.isArray(content)) {
    const part = content.find((item) => item && item.type === 'text' && typeof item.text === 'string');
    if (part) {
      try {
        return JSON.parse(part.text);
      } catch (error) {
        throw fail('上游工具文本不是 JSON', 'UPSTREAM_SHAPE', error);
      }
    }
  }
  throw fail('上游工具响应缺少结构化内容', 'UPSTREAM_SHAPE');
}

async function callTool(ctx, source, args) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    throw fail(`调用上游工具失败：${clean(error?.message) || source}`, 'UPSTREAM_ERROR', error);
  }
  if (!result || result.isError) {
    throw fail(resultError(result), 'UPSTREAM_ERROR');
  }
  return payloadFrom(result);
}

function listFrom(value, depth = 0) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object' || depth > 1) return null;
  for (const key of ['items', 'articles', 'news', 'results', 'stories', 'data']) {
    if (key in value) {
      const found = listFrom(value[key], depth + 1);
      if (found) return found;
    }
  }
  return null;
}

function firstId(row) {
  for (const key of ['id', 'article_id', 'articleId', 'story_id', 'storyId']) {
    const value = row[key];
    if ((typeof value === 'string' || typeof value === 'number') && clean(value)) {
      return String(value);
    }
  }
  return '';
}

function itemId(row) {
  const direct = firstId(row);
  if (direct) return direct;
  for (const key of ['article', 'story']) {
    const nested = row[key];
    if (nested && typeof nested === 'object') {
      const id = firstId(nested);
      if (id) return id;
    }
  }
  return '';
}

function articleRef(id) {
  return `${ID}@article=${encodeURIComponent(id)}`;
}

function itemText(row, id) {
  const title = clean(row.title ?? row.headline ?? row.name);
  const body = clean(row.summary ?? row.description ?? row.excerpt ?? row.text);
  const url = clean(row.url);
  return [title, body].filter(Boolean).join(' — ') || url || `文章 ${id}`;
}

function recordFrom(row) {
  if (!row || typeof row !== 'object') return null;
  const id = itemId(row);
  if (!id) return null;
  return { ref: articleRef(id), text: itemText(row, id) };
}

function recordsFrom(payload) {
  const rows = listFrom(payload);
  if (!rows) throw fail('上游响应缺少新闻列表', 'UPSTREAM_SHAPE');
  const records = rows.map(recordFrom).filter(Boolean);
  if (rows.length && !records.length) {
    throw fail('上游新闻列表缺少可用文章标识', 'UPSTREAM_SHAPE');
  }
  return records;
}

async function latestNews(ctx) {
  const payload = await callTool(ctx, SOURCE.latest, {});
  return { type: 'news', data: { items: recordsFrom(payload) } };
}

async function newestArticleId(ctx) {
  const payload = await callTool(ctx, SOURCE.latest, {});
  const rows = listFrom(payload);
  if (!rows) throw fail('上游响应缺少新闻列表', 'UPSTREAM_SHAPE');
  for (const row of rows) {
    if (row && typeof row === 'object') {
      const id = itemId(row);
      if (id) return id;
    }
  }
  throw fail('最新新闻中没有可读取的文章', 'OBJECT_NOT_FOUND');
}

async function article(address) {
  if (!address) throw fail('未知文章地址', 'OBJECT_INVALID_REF');
  const id = address === 'latest' ? null : address;
  return id;
}

async function getArticle(id, ctx) {
  const articleId = id ?? await newestArticleId(ctx);
  const payload = await callTool(ctx, SOURCE.article, { id: articleId });
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw fail('上游文章响应不是对象', 'UPSTREAM_SHAPE');
  }
  return { type: 'article', data: payload };
}

async function getPlace(name, ctx) {
  if (!name || name.length > 200) throw fail('未知地点地址', 'OBJECT_INVALID_REF');
  const payload = await callTool(ctx, SOURCE.place, { query: name });
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw fail('上游地点响应不是对象', 'UPSTREAM_SHAPE');
  }
  return { type: 'place', data: payload };
}

function decodePart(value, label) {
  try {
    return decodeURIComponent(value).trim();
  } catch (error) {
    throw fail(`${label}编码无效`, 'OBJECT_INVALID_REF', error);
  }
}

export async function resolve(address, meta, ctx) {
  if (typeof address === 'string' && address.startsWith('news=')) {
    if (address !== 'news=latest') throw fail('未知新闻集合地址', 'OBJECT_INVALID_REF');
    return latestNews(ctx);
  }
  if (typeof address === 'string' && address.startsWith('article=')) {
    const raw = address.slice('article='.length);
    if (!raw) throw fail('未知文章地址', 'OBJECT_INVALID_REF');
    const id = raw === 'latest' ? null : decodePart(raw, '文章 ID ');
    return getArticle(id, ctx);
  }
  if (typeof address === 'string' && address.startsWith('place=')) {
    const raw = address.slice('place='.length);
    if (!raw) throw fail('未知地点地址', 'OBJECT_INVALID_REF');
    return getPlace(decodePart(raw, '地点名'), ctx);
  }
  throw fail('未知地址', 'OBJECT_INVALID_REF');
}

function recallLimit(options) {
  const value = Number(options?.recallLimit);
  if (!Number.isFinite(value) || value <= 0) return 10;
  return Math.min(Math.floor(value), 50);
}

function searchFailure(started, error, kind = 'api') {
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: { kind, message: clean(error?.message) || '搜索失败' },
  };
}

export const engine = {
  id: `gateway.search:${ID}`,
  group: 'gateway.search',
  name: 'adios-news',
  displayName: 'Adios 克罗地亚新闻',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['Zadar', 'cijene goriva', 'požar Split'],
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const keyword = clean(query);
      if (!keyword) return searchFailure(started, new Error('查询词不能为空'), 'validation');
      try {
        const payload = await callTool(ctx, SOURCE.search, { query: keyword });
        const results = recordsFrom(payload).slice(0, recallLimit(options));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return searchFailure(started, error);
      }
    },
  },
};
