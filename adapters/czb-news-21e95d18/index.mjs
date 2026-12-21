const ADAPTER_ID = 'czb-news-21e95d18';

const FEEDS = {
  briefs: { type: 'briefs', tool: 'czb_news_latest_reports' },
  topics: { type: 'topics', tool: 'czb_news_list_topics' },
  alerts: { type: 'alerts', tool: 'czb_news_latest_onchain_alerts' },
};

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._~-]{0,127}$/;
const RESULT_KEYS = ['articles', 'items', 'results', 'data'];

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function invalidRef() {
  return Object.assign(new Error('未知或无效的 CZB News 地址'), { code: 'OBJECT_INVALID_REF' });
}

function resultError(result) {
  const content = Array.isArray(result.content) ? result.content : [];
  const text = content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join(' ');
  return oneLine(text) || 'CZB News 上游工具返回错误';
}

function parsePayload(result) {
  if (!result || typeof result !== 'object') {
    throw new Error('CZB News 上游响应无效');
  }
  if (result.isError) {
    throw new Error(resultError(result));
  }
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const content = Array.isArray(result.content) ? result.content : [];
  const part = content.find((entry) => entry && entry.type === 'text' && typeof entry.text === 'string');
  const text = part ? part.text.trim() : '';
  if (!text) {
    throw new Error('CZB News 上游未返回可解析内容');
  }
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function callTool(ctx, name, args) {
  const result = await ctx.mcp.call(name, args);
  return parsePayload(result);
}

function asData(payload) {
  if (Array.isArray(payload)) {
    return { items: payload };
  }
  if (payload && typeof payload === 'object') {
    return payload;
  }
  const text = oneLine(payload);
  if (!text) {
    throw new Error('CZB News 上游返回空数据');
  }
  return { text };
}

function codedError(error) {
  if (error && typeof error.code === 'string' && error.code.startsWith('OBJECT_')) {
    return error;
  }
  const message = oneLine(error?.message) || 'CZB News 上游读取失败';
  let code = 'OBJECT_UPSTREAM_ERROR';
  if (/api.?key|unauthor|forbidden|401|403|认证|密钥/i.test(message)) {
    code = 'OBJECT_AUTH_REQUIRED';
  } else if (/not.?found|404|不存在/i.test(message)) {
    code = 'OBJECT_NOT_FOUND';
  }
  return Object.assign(new Error(message), { code });
}

async function fetchArticle(encodedId, ctx) {
  let rawId;
  try {
    rawId = decodeURIComponent(encodedId);
  } catch {
    throw invalidRef();
  }
  if (!ID_PATTERN.test(rawId)) {
    throw invalidRef();
  }
  const id = /^\d+$/.test(rawId) ? Number(rawId) : rawId;
  const payload = await callTool(ctx, 'czb_news_get_article', { id });
  return { type: 'article', data: asData(payload) };
}

export async function resolve(address, _options, ctx) {
  try {
    const feed = FEEDS[address];
    if (feed) {
      const payload = await callTool(ctx, feed.tool, {});
      return { type: feed.type, data: asData(payload) };
    }
    const match = /^article=(.+)$/.exec(address);
    if (!match) {
      throw invalidRef();
    }
    return await fetchArticle(match[1], ctx);
  } catch (error) {
    throw codedError(error);
  }
}

function nestedRows(value) {
  if (Array.isArray(value)) {
    return value;
  }
  if (!value || typeof value !== 'object') {
    return null;
  }
  for (const key of ['articles', 'items', 'results']) {
    if (Array.isArray(value[key])) {
      return value[key];
    }
  }
  return null;
}

function extractRows(payload) {
  if (Array.isArray(payload)) {
    return payload;
  }
  if (!payload || typeof payload !== 'object') {
    return [];
  }
  for (const key of RESULT_KEYS) {
    const rows = nestedRows(payload[key]);
    if (rows) {
      return rows;
    }
  }
  return [];
}

function pickText(item, keys) {
  for (const key of keys) {
    const value = item[key];
    if (typeof value === 'string' && value.trim()) {
      return oneLine(value);
    }
  }
  return '';
}

function toResult(item) {
  if (!item || typeof item !== 'object') {
    return null;
  }
  const id = item.id ?? item.article_id ?? item.articleId;
  if (id === undefined || id === null || String(id).trim() === '') {
    return null;
  }
  const title = pickText(item, ['title', 'headline', 'name']);
  const summary = pickText(item, ['summary', 'description', 'excerpt', 'abstract']);
  const text = oneLine([title, summary].filter(Boolean).join(' — ')) || `CZB News 文章（ID: ${id}）`;
  return {
    ref: `${ADAPTER_ID}@article=${encodeURIComponent(String(id))}`,
    text,
  };
}

function recallLimit(options) {
  const value = Number(options?.recallLimit);
  return Number.isInteger(value) && value > 0 ? value : 5;
}

export const engine = {
  id: 'gateway.search:czb-news-21e95d18',
  group: 'gateway.search',
  name: 'czb-news-21e95d18',
  displayName: 'CZB News 文章搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['比特币 ETF 资金流', '以太坊 gas 费用', '稳定币监管'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = oneLine(query);
        if (!q) {
          throw new Error('查询词不能为空');
        }
        const payload = await callTool(ctx, 'czb_news_search_articles', { query: q });
        const results = extractRows(payload)
          .map(toResult)
          .filter(Boolean)
          .slice(0, recallLimit(options));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        const message = oneLine(error?.message) || 'CZB News 搜索失败';
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message },
        };
      }
    },
  },
};
