const ADAPTER_ID = 'chenjim-jim-search-docker-ebfe2046';
const TOOL_SEARCH = 'jim_web_search';
const TOOL_SCRAPE = 'jim_web_scrape';
const DOCUMENT_REF = /^document=([A-Za-z0-9_-]+)$/;

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function safeHttpUrl(raw) {
  if (typeof raw !== 'string') return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.href;
  } catch {
    return null;
  }
}

function encodeDocumentRef(url) {
  const token = Buffer.from(url, 'utf8').toString('base64url');
  return `${ADAPTER_ID}@document=${token}`;
}

function decodeDocumentRef(address) {
  const match = DOCUMENT_REF.exec(address);
  if (!match) throw invalidRef('未知的文档地址');
  let raw;
  try {
    raw = Buffer.from(match[1], 'base64url').toString('utf8');
  } catch {
    throw invalidRef('文档地址编码无效');
  }
  const url = safeHttpUrl(raw);
  if (!url) throw invalidRef('文档 URL 无效，仅支持 http/https');
  return url;
}

function cleanText(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim();
}

function resultText(result) {
  if (!result) return '';
  if (typeof result.content === 'string') return result.content;
  if (!Array.isArray(result.content)) return '';
  const part = result.content.find((entry) => entry && typeof entry.text === 'string');
  return part ? part.text : '';
}

function parsePayload(result) {
  let data = result.structuredContent;
  if (data === undefined || data === null) {
    const text = resultText(result);
    if (!text) throw new Error('上游返回为空');
    data = text;
  }
  if (typeof data !== 'string') return data;
  try {
    return JSON.parse(data);
  } catch {
    throw new Error('上游返回不是有效 JSON');
  }
}

function assertNoError(data) {
  if (data && typeof data === 'object' && typeof data.error === 'string') {
    throw new Error(data.error);
  }
  return data;
}

async function callTool(ctx, name, args) {
  const result = await ctx.mcp.call(name, args);
  if (!result) throw new Error('上游无响应');
  if (result.isError) throw new Error(resultText(result) || '上游工具调用失败');
  return assertNoError(parsePayload(result));
}

function throwIfAborted(signal) {
  if (signal && signal.aborted) throw new Error('请求已取消');
}

function asObject(value, message) {
  if (!value || typeof value !== 'object') throw new Error(message);
  return value;
}

function firstResult(data) {
  if (!data || !Array.isArray(data.results)) throw new Error('上游抓取结果格式异常');
  return asObject(data.results[0], '上游抓取结果为空');
}

function optionalText(value, fallback) {
  return typeof value === 'string' ? value : fallback;
}

function extractDocument(data, requestedUrl) {
  const item = firstResult(data);
  if (item.status !== 'ok') {
    throw new Error(optionalText(item.error, '网页正文抓取失败'));
  }
  if (typeof item.markdown !== 'string') throw new Error('上游未返回正文');
  return {
    url: safeHttpUrl(item.url) || requestedUrl,
    markdown: item.markdown,
    scrape_source: optionalText(item.scrape_source, null),
    status: 'ok'
  };
}

export async function resolve(address, options, ctx) {
  throwIfAborted(options?.signal);
  const url = decodeDocumentRef(address);
  const data = await callTool(ctx, TOOL_SCRAPE, { urls: [url] });
  return { type: 'document', data: extractDocument(data, url) };
}

function normalizeSearchItem(item) {
  if (!item || typeof item !== 'object') return null;
  const href = safeHttpUrl(item.url);
  if (!href) return null;
  return {
    href,
    title: cleanText(item.title),
    snippet: cleanText(item.snippet)
  };
}

function searchItems(data, top) {
  if (!data || !Array.isArray(data.results)) {
    throw new Error('上游搜索结果格式异常');
  }
  const items = [];
  for (const raw of data.results) {
    const item = normalizeSearchItem(raw);
    if (!item) continue;
    items.push(item);
    if (items.length >= top) break;
  }
  return items;
}

function clampTop(recallLimit) {
  const value = Number(recallLimit);
  if (!Number.isFinite(value)) return 10;
  return Math.min(20, Math.max(1, Math.trunc(value)));
}

function resultLine(item) {
  const title = item.title || '未命名网页';
  const snippet = item.snippet || '';
  return snippet
    ? `${title} — ${snippet} — ${item.href}`
    : `${title} — ${item.href}`;
}

async function runSearch(query, options, ctx) {
  const q = typeof query === 'string' ? query.trim() : '';
  if (!q) throw new Error('搜索关键词不能为空');
  throwIfAborted(options?.signal);
  const top = clampTop(options?.recallLimit);
  const data = await callTool(ctx, TOOL_SEARCH, { query: q, top });
  return searchItems(data, top).map((item) => ({
    ref: encodeDocumentRef(item.href),
    text: resultLine(item)
  }));
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

export const engine = {
  id: 'gateway.search:chenjim-jim-search-docker-ebfe2046',
  group: 'gateway.search',
  name: 'jim_search',
  displayName: 'jim-search 网页搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['OpenCode CLI agent alternatives', '国家标准 全文 查询']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      try {
        const results = await runSearch(query, options, ctx);
        return { ok: true, latencyMs: Date.now() - startedAt, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: { kind: 'api', message: errorMessage(error) }
        };
      }
    }
  }
};
