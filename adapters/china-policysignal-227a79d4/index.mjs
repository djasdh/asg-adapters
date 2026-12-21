const ADAPTER = 'china-policysignal-227a79d4';

const META = {
  article: {
    search: 'china_policysignal_search_articles',
    get: 'china_policysignal_get_article'
  },
  document: {
    search: 'china_policysignal_search_documents',
    get: 'china_policysignal_get_document'
  }
};

const SEARCH_SOURCES = [
  { type: 'article', tool: 'china_policysignal_search_articles' },
  { type: 'document', tool: 'china_policysignal_search_documents' }
];

function failure(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function firstValue(record, keys) {
  for (const key of keys) {
    const value = record[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return null;
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function upstreamCode(message) {
  if (/auth|unauthor|401|403|login/i.test(message)) return 'OBJECT_AUTH_REQUIRED';
  if (/not found|404|不存在/i.test(message)) return 'OBJECT_NOT_FOUND';
  return undefined;
}

function readError(result) {
  const part = Array.isArray(result?.content)
    ? result.content.find((item) => item && item.type === 'text' && typeof item.text === 'string')
    : null;
  if (part) return oneLine(part.text) || '上游工具返回错误';
  if (result?.structuredContent?.error) return oneLine(result.structuredContent.error);
  return '上游工具返回错误';
}

function decodeResult(result) {
  if (result?.structuredContent !== undefined && result?.structuredContent !== null) {
    return result.structuredContent;
  }
  const part = Array.isArray(result?.content)
    ? result.content.find((item) => item && item.type === 'text' && typeof item.text === 'string')
    : null;
  if (!part) throw failure('上游响应缺少可读取内容');
  try {
    return JSON.parse(part.text);
  } catch {
    return { text: part.text };
  }
}

async function callTool(ctx, name, args) {
  const result = await ctx.mcp.call(name, args);
  if (!result || result.isError) {
    const message = readError(result);
    throw failure(`上游读取失败：${message}`, upstreamCode(message));
  }
  return decodeResult(result);
}

function findRows(value, depth = 0) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object' || depth > 3) return [];
  for (const key of ['results', 'items', 'documents', 'articles', 'data']) {
    if (!(key in value)) continue;
    const rows = findRows(value[key], depth + 1);
    if (rows.length > 0) return rows;
  }
  return [];
}

function normalizeType(value, hint) {
  const text = String(value ?? '').toLowerCase();
  if (text.includes('article')) return 'article';
  if (text.includes('document')) return 'document';
  return hint;
}

function rowInfo(raw, hint) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const id = firstValue(raw, ['id', '_id', 'document_id', 'article_id', 'uuid', 'slug']);
  const title = firstValue(raw, ['title', 'name', 'headline', 'subject']);
  if (id === null && title === null) return null;
  const content = firstValue(raw, ['summary', 'excerpt', 'content', 'text', 'body', 'description']);
  const type = normalizeType(firstValue(raw, ['type', 'kind', 'doc_type', 'document_type', 'category']), hint);
  return {
    type,
    id: id === null ? null : String(id),
    title: title === null ? '' : String(title),
    snippet: content === null ? '' : String(content)
  };
}

function refFor(type, key) {
  return `${ADAPTER}@${type}=${encodeURIComponent(key)}`;
}

function describeCandidate(info) {
  const title = oneLine(info.title);
  const snippet = oneLine(info.snippet).slice(0, 360);
  const text = [title, snippet].filter(Boolean).join(' — ');
  return (text || oneLine(info.id) || '未命名的上游记录').slice(0, 500);
}

function addCandidate(target, info) {
  const key = info.id ?? info.title;
  if (!key) return;
  const ref = refFor(info.type, key);
  if (target.has(ref)) return;
  target.set(ref, { ref, text: describeCandidate(info) });
}

async function searchRows(ctx, hint, query, limit) {
  const data = await callTool(ctx, META[hint].search, { query, limit });
  const rows = findRows(data);
  return rows
    .map((raw) => ({ raw, info: rowInfo(raw, hint) }))
    .filter((entry) => entry.info !== null);
}

function cleanTitle(value) {
  return String(value ?? '').normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
}

function uniqueTitleMatch(rows, title) {
  const wanted = cleanTitle(title);
  const matches = rows.filter((entry) => wanted && cleanTitle(entry.info.title) === wanted);
  if (matches.length === 0) throw failure('未找到与地址标题完全匹配的上游记录', 'OBJECT_NOT_FOUND');
  const ids = new Set(matches.map((entry) => entry.info.id).filter(Boolean));
  if (ids.size > 1) throw failure('标题匹配到多个不同对象，无法确定唯一目标', 'OBJECT_AMBIGUOUS');
  return matches.find((entry) => entry.info.id) || matches[0];
}

function unwrapItem(payload, type) {
  let current = payload;
  for (const key of [type, 'item', 'result', 'data']) {
    if (!current || typeof current !== 'object' || Array.isArray(current)) break;
    if (current[key] && typeof current[key] === 'object' && !Array.isArray(current[key])) {
      current = current[key];
    }
  }
  return current;
}

async function fetchById(ctx, type, id) {
  const data = await callTool(ctx, META[type].get, { id });
  const item = unwrapItem(data, type);
  if (!rowInfo(item, type)) throw failure('上游未返回有效的对象内容', 'OBJECT_NOT_FOUND');
  return item;
}

function decodeKey(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw failure('对象地址编码无效', 'OBJECT_INVALID_REF');
  }
}

function looksLikeId(value) {
  return value.length <= 128 && /^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(value);
}

async function resolveByTitle(ctx, type, title) {
  const rows = await searchRows(ctx, type, title, 10);
  const match = uniqueTitleMatch(rows, title);
  if (match.info.id) return fetchById(ctx, type, match.info.id);
  if (match.info.snippet) return match.raw;
  throw failure('匹配记录缺少可继续读取的标识或正文', 'OBJECT_NOT_FOUND');
}

async function resolveObject(type, key, ctx) {
  if (looksLikeId(key)) return fetchById(ctx, type, key);
  return resolveByTitle(ctx, type, key);
}

export async function resolve(address, _options, ctx) {
  const match = /^(article|document)=(.+)$/.exec(String(address ?? ''));
  if (!match) throw failure('未知地址', 'OBJECT_INVALID_REF');
  const type = match[1];
  const key = decodeKey(match[2]).trim();
  if (!key) throw failure('对象地址缺少标识', 'OBJECT_INVALID_REF');
  const data = await resolveObject(type, key, ctx);
  return { type, data };
}

function recallLimit(options) {
  const value = Number(options?.recallLimit);
  if (!Number.isFinite(value) || value <= 0) return 10;
  return Math.max(1, Math.min(Math.floor(value), 20));
}

async function collectSearchResults(ctx, query, limit) {
  const settled = await Promise.allSettled(
    SEARCH_SOURCES.map((source) => searchRows(ctx, source.type, query, limit))
  );
  const succeeded = settled.filter((item) => item.status === 'fulfilled');
  if (succeeded.length === 0) {
    throw settled[0].reason || failure('上游检索失败');
  }
  const candidates = new Map();
  for (const result of succeeded) {
    for (const entry of result.value) addCandidate(candidates, entry.info);
  }
  return Array.from(candidates.values());
}

function searchFailure(startedAt, error) {
  return {
    ok: false,
    latencyMs: Date.now() - startedAt,
    error: {
      kind: 'api',
      message: error?.message || String(error)
    }
  };
}

export const engine = {
  id: 'gateway.search:china-policysignal-227a79d4',
  group: 'gateway.search',
  name: 'china-policysignal-227a79d4',
  displayName: 'China PolicySignal 政策文献检索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        '二十届三中全会 决定',
        '习近平 自信自立',
        '新质生产力 政策文件'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      const text = String(query ?? '').trim();
      if (!text) {
        return searchFailure(startedAt, failure('检索词不能为空'));
      }
      try {
        const results = await collectSearchResults(ctx, text, recallLimit(options));
        return { ok: true, latencyMs: Date.now() - startedAt, results };
      } catch (error) {
        return searchFailure(startedAt, error);
      }
    }
  }
};
