const TOOL = 'brave_web_search';
const MAX_COUNT = 20;
const REF_PREFIX = 'web-page=';

function fail(message, code) {
  const err = new Error(message);
  if (code) err.code = code;
  return err;
}

function urlKey(value) {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    parsed.hash = '';
    return parsed.href.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

function decodeTarget(raw) {
  let text;
  try {
    text = decodeURIComponent(raw);
  } catch {
    return null;
  }
  const key = urlKey(text);
  if (!key) return null;
  return { url: text, key };
}

function textOf(response) {
  if (!response || !Array.isArray(response.content)) return '';
  const part = response.content.find(c => c && c.type === 'text' && typeof c.text === 'string');
  return part ? part.text : '';
}

function errorText(text) {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean ? clean.slice(0, 300) : 'Brave 搜索调用失败';
}

function payloadOf(response) {
  if (!response) throw fail('上游无响应', 'UPSTREAM_ERROR');
  const text = textOf(response);
  if (response.isError) throw fail(errorText(text), 'UPSTREAM_ERROR');
  if (response.structuredContent) return response.structuredContent;
  if (!text) throw fail('Brave 搜索返回为空', 'UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('Brave 搜索返回不是 JSON', 'UPSTREAM_ERROR');
  }
}

function resultsOf(payload) {
  if (!payload || typeof payload !== 'object') throw fail('Brave 搜索返回格式异常', 'UPSTREAM_ERROR');
  const candidates = [payload.web?.results, payload.results, payload];
  const list = candidates.find(Array.isArray);
  if (!list) throw fail('Brave 返回中缺少结果列表', 'UPSTREAM_ERROR');
  return list.filter(item => item && typeof item.url === 'string');
}

async function searchPages(query, count, ctx) {
  const response = await ctx.mcp.call(TOOL, { query, count, spellcheck: false });
  return resultsOf(payloadOf(response));
}

function pickPage(item) {
  const data = {
    url: item.url,
    title: typeof item.title === 'string' ? item.title : '',
    description: typeof item.description === 'string' ? item.description : ''
  };
  if (typeof item.age === 'string') data.age = item.age;
  if (typeof item.language === 'string') data.language = item.language;
  return data;
}

function clampCount(recallLimit) {
  const n = Number(recallLimit);
  if (!Number.isFinite(n) || n < 1) return 10;
  return Math.min(MAX_COUNT, Math.floor(n));
}

function resultLine(item) {
  const parts = [item.title, item.url, item.description].filter(v => typeof v === 'string' && v.trim());
  return parts.join(' — ').replace(/\s+/g, ' ').trim().slice(0, 600);
}

export async function resolve(address, _options, ctx) {
  if (!address.startsWith(REF_PREFIX)) throw fail('未知地址', 'OBJECT_INVALID_REF');
  const target = decodeTarget(address.slice(REF_PREFIX.length));
  if (!target) throw fail('无效的网页地址', 'OBJECT_INVALID_REF');
  if (target.url.length > 400) throw fail('网页地址超过搜索查询长度限制，无法定位', 'OBJECT_NOT_FOUND');
  const results = await searchPages(target.url, MAX_COUNT, ctx);
  const match = results.find(item => urlKey(item.url) === target.key);
  if (!match) throw fail('Brave 搜索未返回该网页', 'OBJECT_NOT_FOUND');
  return { type: 'web-page', data: pickPage(match) };
}

export const engine = {
  id: 'gateway.search:brave-search',
  group: 'gateway.search',
  name: 'brave-search',
  displayName: 'Brave Search',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Brave Search MCP server', 'Brave Search API documentation']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const q = typeof query === 'string' ? query.trim() : '';
      if (!q) {
        return { ok: false, latencyMs: 0, error: { kind: 'api', message: '查询不能为空' } };
      }
      try {
        const limit = clampCount(options?.recallLimit);
        const items = await searchPages(q, limit, ctx);
        const results = items
          .slice(0, limit)
          .filter(item => urlKey(item.url))
          .map(item => ({
            ref: 'brave-search@web-page=' + encodeURIComponent(item.url),
            text: resultLine(item)
          }));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: err?.message || 'Brave 搜索失败' }
        };
      }
    }
  }
};
