const ADAPTER = 'fyi-carbon-carbon-fyi-e434ff73';

const ALIASES = {
  carbon: 'fyi_carbon',
  news: 'fyi_news',
  price: 'fyi_price'
};

const SENTINELS = {
  carbon: 'all',
  news: 'latest',
  price: 'latest'
};

const ID_KEYS = [
  'id', '_id', 'slug', 'uuid', 'projectId', 'project_id',
  'articleId', 'article_id', 'newsId', 'news_id',
  'priceId', 'price_id', 'url', 'link'
];

const CONTAINER_KEYS = [
  'items', 'results', 'articles', 'prices', 'records',
  'rows', 'data', 'news', 'projects'
];

const WRAPPER_KEYS = ['data', 'item', 'result', 'record', 'payload'];

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function cleanText(value, maxLength = 800) {
  if (value === null || value === undefined) return '';
  const text = String(value).replace(/\s+/g, ' ').trim();
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength - 1)}…`;
}

function upstreamText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const parts = content
    .map(part => (part && typeof part.text === 'string' ? part.text : ''))
    .filter(Boolean);
  return cleanText(parts.join(' '));
}

function parsePayload(result) {
  if (result && result.structuredContent !== null && result.structuredContent !== undefined) {
    return result.structuredContent;
  }
  const text = upstreamText(result);
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function callTool(ctx, type, args) {
  const alias = ALIASES[type];
  if (!alias) throw fail('未知的上游对象类型', 'OBJECT_INVALID_REF');

  let result;
  try {
    result = await ctx.mcp.call(alias, args);
  } catch (error) {
    throw fail(error?.message || '上游 MCP 调用失败', 'OBJECT_UPSTREAM_ERROR');
  }

  if (result && result.isError) {
    const message = upstreamText(result) || '上游 MCP 返回错误';
    const code = /401|403|unauthor|forbidden|auth|api[ _-]?key|token/i.test(message)
      ? 'OBJECT_AUTH_REQUIRED'
      : 'OBJECT_UPSTREAM_ERROR';
    throw fail(message, code);
  }

  return parsePayload(result);
}

function extractId(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
  for (const key of ID_KEYS) {
    const value = row[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return null;
}

function findArray(value, depth = 0) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object' || depth > 2) return null;
  for (const key of CONTAINER_KEYS) {
    const found = findArray(value[key], depth + 1);
    if (found) return found;
  }
  return null;
}

function toRows(payload) {
  const rows = findArray(payload);
  if (rows) return rows;
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    if (Object.keys(payload).length === 0) return [];
    if (extractId(payload) !== null) return [payload];
  }
  throw fail('上游响应不是可解析的记录列表', 'OBJECT_UPSTREAM_INVALID');
}

function unwrapItem(value) {
  let current = value;
  for (let depth = 0; depth < 3; depth += 1) {
    if (!current || typeof current !== 'object' || Array.isArray(current)) return current;
    if (extractId(current) !== null) return current;
    let next = null;
    for (const key of WRAPPER_KEYS) {
      if (current[key] && typeof current[key] === 'object') {
        next = current[key];
        break;
      }
    }
    if (!next) return current;
    current = next;
  }
  return current;
}

function matchRow(rows, targetId) {
  for (const row of rows) {
    const id = extractId(row);
    if (id !== null && String(id) === targetId) return row;
  }
  throw fail('未找到指定对象', 'OBJECT_NOT_FOUND');
}

function pickItem(payload, id) {
  const targetId = String(id);
  const unwrapped = unwrapItem(payload);

  if (Array.isArray(unwrapped)) return matchRow(unwrapped, targetId);

  if (unwrapped && typeof unwrapped === 'object') {
    const rows = findArray(unwrapped);
    if (rows) return matchRow(rows, targetId);

    const actualId = extractId(unwrapped);
    if (actualId !== null && String(actualId) !== targetId) {
      throw fail('未找到指定对象', 'OBJECT_NOT_FOUND');
    }
    if (Object.keys(unwrapped).length > 0) return unwrapped;
  }

  throw fail('未找到指定对象', 'OBJECT_NOT_FOUND');
}

function refFor(type, id) {
  return `${ADAPTER}@${type}=${encodeURIComponent(String(id))}`;
}

function firstField(row, keys) {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === 'string' && value.trim()) return cleanText(value);
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return '';
}

function rowText(row) {
  if (!row || typeof row !== 'object') return '';
  const title = firstField(row, [
    'title', 'name', 'headline', 'question', 'label'
  ]);
  const detail = firstField(row, [
    'summary', 'description', 'excerpt', 'content', 'text',
    'answer', 'date', 'publishedAt', 'price', 'value'
  ]);
  if (title && detail && title !== detail) return cleanText(`${title} - ${detail}`);
  if (title || detail) return title || detail;
  const id = extractId(row);
  return id === null ? '' : `记录 ${id}`;
}

async function readCollection(ctx, type) {
  const payload = await callTool(ctx, type, {});
  const rows = toRows(payload);
  const items = [];

  for (const row of rows) {
    const id = extractId(row);
    if (id === null) continue;
    const text = rowText(row);
    const record = { ref: refFor(type, id) };
    if (text) record.text = text;
    items.push(record);
  }

  if (rows.length > 0 && items.length === 0) {
    throw fail('上游记录缺少可寻址标识', 'OBJECT_UPSTREAM_INVALID');
  }

  return { type, data: { items } };
}

function coerceId(id) {
  if (!/^-?\d+$/.test(id)) return id;
  const numeric = Number(id);
  return Number.isSafeInteger(numeric) ? numeric : id;
}

async function readItem(ctx, type, token) {
  let id;
  try {
    id = decodeURIComponent(token);
  } catch {
    throw fail('对象标识编码无效', 'OBJECT_INVALID_REF');
  }
  if (!id) throw fail('对象标识不能为空', 'OBJECT_INVALID_REF');

  const payload = await callTool(ctx, type, { id: coerceId(id) });
  const item = pickItem(payload, id);
  return { type, data: item };
}

export async function resolve(address, options, ctx) {
  const match = /^(carbon|news|price)=([^=]+)$/.exec(address);
  if (!match) throw fail('未知的对象地址', 'OBJECT_INVALID_REF');

  const type = match[1];
  const token = match[2];
  if (token === SENTINELS[type]) return readCollection(ctx, type);
  return readItem(ctx, type, token);
}

function recallLimit(value, fallback = 10) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return fallback;
  return Math.min(Math.floor(numeric), 50);
}

function searchResults(rows, query, limit) {
  const results = [];
  for (const row of rows) {
    const id = extractId(row);
    if (id === null) continue;
    results.push({
      ref: refFor('carbon', id),
      text: rowText(row) || query
    });
    if (results.length >= limit) break;
  }
  return results;
}

export const engine = {
  id: `gateway.search:${ADAPTER}`,
  group: 'gateway.search',
  name: ADAPTER,
  displayName: 'Carbon.fyi 碳市场搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'renewable energy carbon credits',
        'cookstove carbon project',
        'nature based carbon credits'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const normalizedQuery = cleanText(query, 500);
        if (!normalizedQuery) {
          return { ok: true, latencyMs: Date.now() - started, results: [] };
        }

        const limit = recallLimit(options?.recallLimit, 10);
        const payload = await callTool(ctx, 'carbon', {
          query: normalizedQuery,
          limit
        });
        const rows = toRows(payload);
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: searchResults(rows, normalizedQuery, limit)
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: 'api',
            message: error?.message || '搜索失败'
          }
        };
      }
    }
  }
};
