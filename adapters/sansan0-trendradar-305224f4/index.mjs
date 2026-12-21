const ADAPTER = 'sansan0-trendradar-305224f4';

const SRC = {
  latest: 'trendradar_get_latest_news',
  byDate: 'trendradar_get_news_by_date',
  topics: 'trendradar_get_trending_topics',
  search: 'trendradar_search_news'
};

const MODES = new Set(['current', 'daily', 'weekly', 'monthly']);

function fail(message, code = 'OBJECT_INVALID_RESPONSE') {
  throw Object.assign(new Error(message), { code });
}

function cleanText(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

function isValidDate(value) {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function parseMaybe(value) {
  if (typeof value !== 'string') return value;
  const text = value.trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { __text: text };
  }
}

function contentText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function readResult(result) {
  if (result?.isError) {
    const message = contentText(result) || '上游工具返回错误';
    const code = /auth|unauthor|forbidden|api[\s_-]?key|token/i.test(message)
      ? 'OBJECT_AUTH_REQUIRED'
      : 'OBJECT_UPSTREAM_ERROR';
    fail(message, code);
  }
  let payload = result?.structuredContent;
  if (payload == null) payload = parseMaybe(contentText(result));
  if (typeof payload === 'string') payload = parseMaybe(payload);
  if (payload && typeof payload === 'object' && typeof payload.result === 'string') {
    payload = parseMaybe(payload.result);
  }
  if (payload == null) fail('上游未返回可解析的数据');
  return payload;
}

function collectArrays(value, output = [], depth = 0) {
  if (value == null || depth > 6) return output;
  if (Array.isArray(value)) {
    const usable = value.filter((item) =>
      typeof item === 'string' || (item && typeof item === 'object' && !Array.isArray(item))
    );
    if (usable.length) output.push(usable);
    else for (const item of value) collectArrays(item, output, depth + 1);
    return output;
  }
  if (typeof value === 'object') {
    for (const item of Object.values(value)) collectArrays(item, output, depth + 1);
  }
  return output;
}

function numberedItems(text) {
  const items = [];
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(?:\d+[.、)]|[-*])\s+(.+)$/.exec(line);
    if (!match) continue;
    const title = cleanText(match[1].replace(/\*\*/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1'));
    if (title) items.push({ title });
  }
  return items;
}

function textItems(text) {
  const linked = [];
  const pattern = /\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g;
  for (const match of text.matchAll(pattern)) {
    linked.push({ title: cleanText(match[1]), url: match[2] });
  }
  return linked.length ? linked : numberedItems(text);
}

function normalizeItem(raw, index) {
  if (typeof raw === 'string') {
    const title = cleanText(raw);
    return title ? { title } : null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const item = { ...raw };
  const title = raw.title ?? raw.name ?? raw.word ?? raw.topic ?? raw.question;
  if (title != null) item.title = cleanText(title);
  if (item.url == null && item.link != null) item.url = item.link;
  if (!item.title && !item.url) return null;
  const rank = Number(item.rank ?? item.position);
  item.rank = Number.isFinite(rank) && rank > 0 ? rank : index + 1;
  return item;
}

function extractItems(payload) {
  if (payload?.__text) return textItems(payload.__text);
  const arrays = collectArrays(payload);
  const items = [];
  for (const array of arrays) {
    for (const raw of array) {
      const item = normalizeItem(raw, items.length);
      if (item) items.push(item);
    }
  }
  return items;
}

async function fetchItems(ctx, source, args) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    fail(error?.message || '上游 MCP 调用失败', 'OBJECT_UPSTREAM_ERROR');
  }
  return extractItems(readResult(result));
}

function encodeQuery(query) {
  return Buffer.from(query, 'utf8').toString('base64url');
}

function decodeQuery(token) {
  const query = Buffer.from(token, 'base64url').toString('utf8').trim();
  if (!query) fail('搜索关键词为空', 'OBJECT_INVALID_REF');
  return query;
}

function parseNewsRef(address) {
  const match = /^news=(latest|date:(\d{4}-\d{2}-\d{2})|search:([A-Za-z0-9_-]+)):(\d+)$/.exec(address);
  if (!match) fail('未知的新闻地址', 'OBJECT_INVALID_REF');
  const index = Number(match[4]);
  if (!Number.isSafeInteger(index) || index < 1 || index > 200) {
    fail('新闻序号超出范围', 'OBJECT_INVALID_REF');
  }
  if (match[2] && !isValidDate(match[2])) fail('新闻日期格式无效', 'OBJECT_INVALID_REF');
  return { kind: match[1].split(':')[0], date: match[2], token: match[3], index };
}

async function resolveNews(ref, ctx) {
  const lookup = parseNewsRef(ref);
  let items;
  if (lookup.kind === 'latest') {
    items = await fetchItems(ctx, SRC.latest, { limit: lookup.index, include_url: true });
  } else if (lookup.kind === 'date') {
    items = await fetchItems(ctx, SRC.byDate, { date: lookup.date, limit: lookup.index, include_url: true });
  } else {
    const query = decodeQuery(lookup.token);
    items = await fetchItems(ctx, SRC.search, { query, limit: lookup.index, include_url: true });
  }
  const item = items[lookup.index - 1];
  if (!item) fail('该位置没有对应的新闻', 'OBJECT_NOT_FOUND');
  return { type: 'news', data: item };
}

async function resolveTrend(ref, ctx) {
  const match = /^trend=(current|daily|weekly|monthly):(\d+)$/.exec(ref);
  if (!match) fail('未知的热点地址', 'OBJECT_INVALID_REF');
  const mode = match[1];
  const index = Number(match[2]);
  if (!MODES.has(mode) || !Number.isSafeInteger(index) || index < 1 || index > 200) {
    fail('热点模式或序号无效', 'OBJECT_INVALID_REF');
  }
  const items = await fetchItems(ctx, SRC.topics, { top_n: index, mode });
  const item = items[index - 1];
  if (!item) fail('该位置没有对应的热点话题', 'OBJECT_NOT_FOUND');
  return { type: 'trend', data: { ...item, rank: item.rank ?? index, mode } };
}

export async function resolve(address, options, ctx) {
  if (address.startsWith('news=')) return resolveNews(address, ctx);
  if (address.startsWith('trend=')) return resolveTrend(address, ctx);
  fail('未知地址', 'OBJECT_INVALID_REF');
}

function resultText(item) {
  return cleanText([item.title, item.url, item.summary].filter(Boolean).join(' '));
}

export const engine = {
  id: 'gateway.search:sansan0-trendradar-305224f4',
  group: 'gateway.search',
  name: 'trendradar',
  displayName: 'TrendRadar 新闻搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['人工智能', '新能源汽车', '科技']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const recallLimit = Math.min(Math.max(Number(options?.recallLimit) || 10, 1), 50);
      try {
        if (!cleanText(query)) throw new Error('搜索关键词不能为空');
        const items = await fetchItems(ctx, SRC.search, {
          query: cleanText(query),
          limit: recallLimit,
          include_url: true
        });
        const token = encodeQuery(cleanText(query));
        const results = items.slice(0, recallLimit).map((item, index) => ({
          ref: `${ADAPTER}@news=search:${token}:${index + 1}`,
          text: resultText(item)
        })).filter((entry) => entry.text);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || 'TrendRadar 搜索失败' }
        };
      }
    }
  }
};
