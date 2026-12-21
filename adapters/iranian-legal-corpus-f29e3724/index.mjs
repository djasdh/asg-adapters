const ADAPTER = 'iranian-legal-corpus-f29e3724';
const SEARCH_TOOL = 'chistara_search_law_articles';
const LOOKUP_TOOL = 'chistara_lookup_law_article';
const AUTH_RE = /auth|unauthor|token|401|403|credential|اشتراک|توکن/i;
const NOT_FOUND_RE = /not\s*found|404|یافت\s*نشد|پیدا\s*نشد/i;

function fail(message, code) {
  return Object.assign(new Error(message), code ? { code } : {});
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function errorMessage(err) {
  if (err && typeof err.message === 'string' && err.message.trim()) return err.message.trim();
  return '请求失败';
}

function upstreamMessage(result) {
  const text = (Array.isArray(result?.content) ? result.content : [])
    .filter((item) => item?.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join(' ')
    .trim();
  if (text) return text;
  const payload = result?.structuredContent;
  if (isObject(payload)) {
    const message = payload.message ?? payload.error?.message ?? payload.error;
    if (typeof message === 'string' && message.trim()) return message.trim();
  }
  return '上游工具调用失败';
}

function parsePayload(result) {
  const payload = result?.structuredContent;
  if (payload !== null && payload !== undefined) return payload;
  const text = (Array.isArray(result?.content) ? result.content : [])
    .filter((item) => item?.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n')
    .trim();
  if (!text) throw new Error('上游未返回内容');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function listFrom(value) {
  if (Array.isArray(value)) return value;
  if (!isObject(value)) return null;
  for (const key of ['results', 'articles', 'items', 'hits']) {
    if (Array.isArray(value[key])) return value[key];
  }
  return null;
}

function pickId(item) {
  if (!isObject(item)) return null;
  const id = item.article_id ?? item.articleId ?? item.id;
  if (id === null || id === undefined || id === '') return null;
  return String(id);
}

function extractItems(payload) {
  const direct = listFrom(payload);
  if (direct) return direct;
  const nested = listFrom(payload?.data);
  if (nested) return nested;
  if (pickId(payload)) return [payload];
  if (typeof payload?.text === 'string' && payload.text.trim()) return [{ text: payload.text }];
  return [];
}

function oneLine(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim();
}

function toResult(item) {
  const id = pickId(item);
  if (!id) return null;
  const title = oneLine(item.title ?? item.name ?? item.article_title);
  const snippet = oneLine(item.snippet ?? item.excerpt ?? item.text ?? item.content);
  const url = oneLine(item.source_url ?? item.url);
  const text = oneLine([title, snippet, url].filter(Boolean).join(' — '));
  return {
    ref: `${ADAPTER}@article=${encodeURIComponent(id)}`,
    text: text || id
  };
}

function recallLimit(options) {
  const value = Math.trunc(Number(options?.recallLimit));
  if (!Number.isFinite(value)) return 5;
  return Math.min(20, Math.max(1, value));
}

function elapsed(started) {
  return Math.max(1, Date.now() - started);
}

function searchError(started, message) {
  return {
    ok: false,
    latencyMs: elapsed(started),
    error: { kind: 'api', message }
  };
}

function mapReadError(err) {
  if (typeof err?.code === 'string' && err.code.startsWith('OBJECT_')) return err;
  const message = errorMessage(err);
  let code = 'OBJECT_READ_FAILED';
  if (AUTH_RE.test(message)) code = 'OBJECT_AUTH_REQUIRED';
  else if (NOT_FOUND_RE.test(message)) code = 'OBJECT_NOT_FOUND';
  return fail(message, code);
}

function decodeId(address) {
  const match = /^article=(.+)$/.exec(String(address ?? ''));
  if (!match) throw fail('对象地址格式应为 article=<id>', 'OBJECT_INVALID_REF');
  let id;
  try {
    id = decodeURIComponent(match[1]);
  } catch {
    throw fail('对象地址编码无效', 'OBJECT_INVALID_REF');
  }
  if (!id) throw fail('对象地址缺少 ID', 'OBJECT_INVALID_REF');
  return id;
}

async function callLookup(id, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(LOOKUP_TOOL, { article_id: id });
  } catch (err) {
    throw mapReadError(err);
  }
  if (result?.isError) throw mapReadError(new Error(upstreamMessage(result)));
  return parsePayload(result);
}

function unwrapArticle(payload) {
  if (!isObject(payload)) throw fail('上游返回格式无效', 'OBJECT_READ_FAILED');
  const article = isObject(payload.article) ? payload.article : payload;
  if (Object.keys(article).length === 0) throw fail('未找到指定法律条文', 'OBJECT_NOT_FOUND');
  return article;
}

export async function resolve(address, { signal, version } = {}, ctx) {
  void signal;
  void version;
  const id = decodeId(address);
  const payload = await callLookup(id, ctx);
  return { type: 'article', data: unwrapArticle(payload) };
}

export const engine = {
  id: 'gateway.search:iranian-legal-corpus-f29e3724',
  group: 'gateway.search',
  name: 'iranian-legal-corpus-f29e3724',
  displayName: 'چیستارا — پیکره حقوقی ایران',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'ماده ۱ قانون مدنی',
        'قانون کار',
        'نظریه مشورتی'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = typeof query === 'string' ? query.trim() : '';
        if (!q) return searchError(started, '查询不能为空');
        const limit = recallLimit(options);
        const result = await ctx.mcp.call(SEARCH_TOOL, { query: q, limit });
        if (result?.isError) throw new Error(upstreamMessage(result));
        const items = extractItems(parsePayload(result));
        const results = items.map(toResult).filter(Boolean).slice(0, limit);
        return { ok: true, latencyMs: elapsed(started), results };
      } catch (err) {
        return searchError(started, errorMessage(err));
      }
    }
  }
};
