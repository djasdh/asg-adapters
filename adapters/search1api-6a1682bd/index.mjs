const ADAPTER = 'search1api-6a1682bd';
const MAX_SEARCH_RESULTS = 50;
const AUTH_PATTERN =
  /unauthori[sz]ed|authentication|credential|api[\s_-]*key|forbidden|401|403|-32001|missing[^.]*key|invalid[^.]*key/i;

function fail(message, code) {
  throw Object.assign(new Error(message), code ? { code } : {});
}

function authFail() {
  fail('需要 Search1API 凭据（SEARCH1API_KEY 或 OAuth）', 'OBJECT_AUTH_REQUIRED');
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function isObjectError(error) {
  return typeof error?.code === 'string' && error.code.startsWith('OBJECT_');
}

function looksAuth(error) {
  const text =
    typeof error === 'string'
      ? error
      : `${error?.message ?? ''} ${error?.code ?? ''}`;
  return AUTH_PATTERN.test(text);
}

function upstreamMessage(error) {
  return oneLine(error?.message || error || '未知错误');
}

function isHttpUrl(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

function articleRef(url) {
  return `${ADAPTER}@article=${Buffer.from(url, 'utf8').toString('base64url')}`;
}

function resultText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join('\n')
    .trim();
}

function readPayload(result) {
  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object') return structured;
  const text = resultText(result);
  if (!text) fail('上游未返回可解析的数据', 'OBJECT_UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    fail('上游返回了非 JSON 内容', 'OBJECT_UPSTREAM_ERROR');
  }
}

function handleToolError(text) {
  const message = text || '上游工具返回错误';
  if (looksAuth({ message })) authFail();
  fail(`上游读取失败：${oneLine(message)}`, 'OBJECT_UPSTREAM_ERROR');
}

async function callTool(ctx, source, args) {
  try {
    const result = await ctx.mcp.call(source, args);
    if (result?.isError) handleToolError(resultText(result));
    return readPayload(result);
  } catch (error) {
    if (isObjectError(error)) throw error;
    if (looksAuth(error)) authFail();
    fail(`上游调用失败：${upstreamMessage(error)}`, 'OBJECT_UPSTREAM_ERROR');
  }
}

function resultArray(payload, label) {
  if (!Array.isArray(payload?.results)) {
    fail(`上游${label}响应格式异常`, 'OBJECT_UPSTREAM_ERROR');
  }
  return payload.results;
}

function referenceItems(rows) {
  return rows
    .filter((row) => row && isHttpUrl(row.link))
    .map((row) => {
      const text = oneLine(
        [row.title, row.snippet].filter(Boolean).join(' — ')
      );
      return { ref: articleRef(row.link), text: text || row.link };
    });
}

function decodeQuery(raw) {
  let query;
  try {
    query = decodeURIComponent(raw);
  } catch {
    return fail('新闻查询编码无效', 'OBJECT_INVALID_REF');
  }
  if (!query.trim()) fail('新闻查询不能为空', 'OBJECT_INVALID_REF');
  return query.trim();
}

function decodeArticleRef(token) {
  if (!/^[A-Za-z0-9_-]{8,4096}$/.test(token)) {
    fail('article 地址无效', 'OBJECT_INVALID_REF');
  }
  let url;
  try {
    url = Buffer.from(token, 'base64url').toString('utf8');
  } catch {
    return fail('article 地址编码无效', 'OBJECT_INVALID_REF');
  }
  if (!isHttpUrl(url)) fail('article 地址不是 http/https URL', 'OBJECT_INVALID_REF');
  return url;
}

function firstCrawlResult(payload) {
  const rows = payload?.results;
  const row = Array.isArray(rows) ? rows[0] : rows;
  if (!row || typeof row !== 'object') {
    fail('上游抓取响应格式异常', 'OBJECT_UPSTREAM_ERROR');
  }
  return row;
}

function textField(row, key) {
  const value = row?.[key];
  return typeof value === 'string' && value.trim() ? value : undefined;
}

function stringList(value) {
  if (!Array.isArray(value)) return [];
  return value.filter((item) => typeof item === 'string' && item.trim());
}

function articleBody(row) {
  const content = textField(row, 'content');
  const summary = textField(row, 'summary');
  const highlights = stringList(row.highlights);
  const fields = {};
  if (content) fields.content = content;
  if (summary) fields.summary = summary;
  if (highlights.length) fields.highlights = highlights;
  return { fields, hasBody: Boolean(content || summary || highlights.length) };
}

function toArticle(payload, url) {
  const row = firstCrawlResult(payload);
  const title = oneLine(row.title);
  const body = articleBody(row);
  if (!title && !body.hasBody) {
    fail('上游未返回可用的网页内容', 'OBJECT_UPSTREAM_ERROR');
  }
  const link = isHttpUrl(row.link) ? row.link : url;
  return { url, link, title, ...body.fields };
}

async function resolveNews(raw, ctx) {
  const query = decodeQuery(raw);
  const payload = await callTool(ctx, 'search1api_news', { query });
  return { type: 'news', data: { items: referenceItems(resultArray(payload, '新闻')) } };
}

async function resolveArticle(token, ctx) {
  const url = decodeArticleRef(token);
  const payload = await callTool(ctx, 'search1api_crawl', { url });
  return { type: 'article', data: toArticle(payload, url) };
}

export async function resolve(address, { signal, version }, ctx) {
  const news = /^news=(.+)$/.exec(address);
  if (news) return resolveNews(news[1], ctx);
  const article = /^article=([A-Za-z0-9_-]+)$/.exec(address);
  if (article) return resolveArticle(article[1], ctx);
  fail('未知地址', 'OBJECT_INVALID_REF');
}

function searchLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 10;
  return Math.min(Math.max(Math.trunc(number), 1), MAX_SEARCH_RESULTS);
}

async function runSearch(query, options, ctx) {
  const started = Date.now();
  try {
    const q = oneLine(query);
    if (!q) fail('查询不能为空', 'OBJECT_INVALID_REF');
    const payload = await callTool(ctx, 'search1api_search', {
      query: q,
      max_results: searchLimit(options?.recallLimit),
    });
    return {
      ok: true,
      latencyMs: Date.now() - started,
      results: referenceItems(resultArray(payload, '搜索')),
    };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: oneLine(error?.message || '搜索失败') },
    };
  }
}

export const engine = {
  id: 'gateway.search:search1api-6a1682bd',
  group: 'gateway.search',
  name: 'search1api-6a1682bd',
  displayName: 'Search1API 网页搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Search1API MCP 文档', '最新人工智能新闻'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      return runSearch(query, options, ctx);
    },
  },
};
