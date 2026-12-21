export const ADAPTER_ID = 'firecrawl-official';

const PAGE_PREFIX = 'web-page=';
const SCRAPE_SOURCE = 'firecrawl_official_scrape';
const SEARCH_SOURCE = 'firecrawl_official_search';

const isObject = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function stringField(...values) {
  for (const value of values) {
    if (typeof value === 'string') return value;
  }
  return undefined;
}

function textContent(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((item) => item?.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n')
    .trim();
}

function payloadOf(result) {
  if (isObject(result?.structuredContent)) return result.structuredContent;
  if (Array.isArray(result?.structuredContent)) return result.structuredContent;
  const text = textContent(result);
  if (!text) throw new Error('上游返回为空');
  try {
    const parsed = JSON.parse(text);
    if (isObject(parsed) || Array.isArray(parsed)) return parsed;
  } catch {
    // 非 JSON 文本按正文处理
  }
  return { text };
}

function resultMessage(result) {
  const body = isObject(result?.structuredContent)
    ? result.structuredContent
    : {};
  const error = body.error;
  if (typeof error === 'string' && error.trim()) return error.trim();
  if (isObject(error)) {
    const nested = stringField(error.message, error.error);
    if (nested && nested.trim()) return nested.trim();
  }
  return stringField(body.message, textContent(result)) || '上游工具返回错误';
}

async function callUpstream(ctx, source, args) {
  const result = await ctx.mcp.call(source, args);
  if (!result) throw new Error('上游无响应');
  if (result.isError) throw new Error(resultMessage(result));
  return payloadOf(result);
}

function objectError(error, fallbackCode) {
  const message = error instanceof Error ? error.message : String(error);
  let code = fallbackCode;
  if (/unauthor|forbidden|api[ _-]?key|credential|401|403/i.test(message)) {
    code = 'OBJECT_AUTH_REQUIRED';
  } else if (/not found|404/i.test(message)) {
    code = 'OBJECT_NOT_FOUND';
  }
  return Object.assign(new Error(message), { code });
}

function invalidRef() {
  return Object.assign(new Error('无效的 web-page 地址'), {
    code: 'OBJECT_INVALID_REF'
  });
}

function parsePageUrl(address) {
  if (typeof address !== 'string' || !address.startsWith(PAGE_PREFIX)) {
    throw invalidRef();
  }
  const raw = address.slice(PAGE_PREFIX.length).trim();
  if (!raw || /\s/.test(raw)) throw invalidRef();
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw invalidRef();
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw invalidRef();
  }
  return raw;
}

function pageFromPayload(payload, requestedUrl) {
  if (isObject(payload) && payload.success === false) {
    throw new Error(stringField(payload.error, payload.message) || '页面读取失败');
  }
  const wrapped = isObject(payload?.data);
  const data = wrapped ? payload.data : payload;
  const metadata = isObject(data?.metadata) ? data.metadata : {};
  const markdown = stringField(
    data?.markdown,
    data?.html,
    data?.rawHtml,
    data?.text,
    wrapped ? undefined : payload?.text
  );
  if (markdown === undefined) throw new Error('上游未返回页面正文');
  const title = stringField(data?.title, metadata.title);
  const url =
    stringField(metadata.sourceURL, metadata.url, data?.url) || requestedUrl;
  const page = { url, markdown };
  if (title) page.title = title;
  if (Object.keys(metadata).length > 0) page.metadata = metadata;
  return page;
}

export async function resolve(address, _options, ctx) {
  const url = parsePageUrl(address);
  let payload;
  try {
    payload = await callUpstream(ctx, SCRAPE_SOURCE, { url });
    const data = pageFromPayload(payload, url);
    return { type: 'web-page', data };
  } catch (error) {
    throw objectError(error, 'UPSTREAM_ERROR');
  }
}

function searchItems(payload) {
  if (Array.isArray(payload)) return payload;
  if (!isObject(payload)) return [];
  if (payload.success === false) {
    throw new Error(stringField(payload.error, payload.message) || '搜索失败');
  }
  const containers = [payload.data, payload];
  for (const container of containers) {
    if (Array.isArray(container)) return container;
    if (!isObject(container)) continue;
    const lists = ['web', 'results', 'items', 'news', 'images']
      .map((key) => container[key])
      .filter(Array.isArray);
    const nonEmpty = lists.find((list) => list.length > 0);
    if (nonEmpty) return nonEmpty;
    if (lists.length > 0) return lists[0];
  }
  if (typeof payload.text === 'string' && payload.text.trim()) {
    throw new Error('上游搜索响应不是可解析的候选列表');
  }
  return [];
}

function searchEntry(item) {
  if (!isObject(item)) return undefined;
  const rawUrl = stringField(item.url, item.link);
  if (!rawUrl || /\s/.test(rawUrl)) return undefined;
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return undefined;
  }
  const metadata = isObject(item.metadata) ? item.metadata : {};
  const title = stringField(item.title, metadata.title) || rawUrl;
  const snippet =
    stringField(
      item.description,
      item.snippet,
      item.markdown,
      item.content,
      metadata.description
    ) || '';
  const text = [title, snippet, rawUrl]
    .filter((part) => part && part.trim())
    .join(' — ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 800);
  return { ref: `${ADAPTER_ID}@web-page=${rawUrl}`, text };
}

async function search(query, options, ctx) {
  const started = Date.now();
  try {
    const q = typeof query === 'string' ? query.trim() : '';
    if (!q) throw new Error('查询词不能为空');
    const asked = Number(options?.recallLimit);
    const limit =
      Number.isFinite(asked) && asked > 0
        ? Math.min(100, Math.floor(asked))
        : 5;
    const payload = await callUpstream(ctx, SEARCH_SOURCE, {
      query: q,
      limit
    });
    const results = searchItems(payload).map(searchEntry).filter(Boolean);
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message }
    };
  }
}

export const engine = {
  id: 'gateway.search:firecrawl-official',
  group: 'gateway.search',
  name: 'firecrawl-official',
  displayName: 'Firecrawl 网页搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'Firecrawl MCP server keyless mode',
        'Firecrawl v2 scrape API documentation'
      ]
    }
  ],
  runtime: { kind: 'search', search }
};
