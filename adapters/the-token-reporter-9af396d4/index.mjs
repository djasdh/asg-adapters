const ADAPTER_ID = 'the-token-reporter-9af396d4';
const SEARCH_SOURCE = 'tokenreporter_search';
const ENGINE_ID = `gateway.search:${ADAPTER_ID}`;
const URL_KEYS = ['url', 'link', 'source_url', 'sourceUrl', 'html_url', 'href'];
const TITLE_KEYS = ['title', 'name'];
const SUMMARY_KEYS = ['summary', 'description', 'snippet', 'excerpt', 'text', 'content'];
const KIND_KEYS = ['kind', 'type', 'category'];
const DATE_KEYS = ['published_at', 'publishedAt', 'date', 'published'];

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function optionalText(value) {
  if (value == null) return '';
  return String(value).replace(/\s+/g, ' ').trim();
}

function pick(obj, keys) {
  if (!obj || typeof obj !== 'object') return undefined;
  for (const key of keys) {
    if (obj[key] != null && obj[key] !== '') return obj[key];
  }
  return undefined;
}

function canonicalUrl(value) {
  if (typeof value !== 'string' || value.trim() === '') return null;
  try {
    const u = new URL(value.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    u.hash = '';
    for (const key of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content']) {
      u.searchParams.delete(key);
    }
    return u.toString().replace(/\/$/, '');
  } catch {
    return null;
  }
}

function parseAddress(address) {
  const match = /^(news|event|model|project)=([^|]+)(?:\|([^|]*))?$/.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '地址格式无效');
  try {
    const url = canonicalUrl(decodeURIComponent(match[2]));
    if (!url) throw new Error('URL 无效');
    const title = match[3] ? optionalText(decodeURIComponent(match[3])) : '';
    return { type: match[1], url, title };
  } catch (error) {
    if (error.code === 'OBJECT_INVALID_REF') throw error;
    throw fail('OBJECT_INVALID_REF', '地址编码或 URL 无效');
  }
}

function extractItems(payload, depth) {
  if (depth > 3) return [];
  if (!payload || typeof payload !== 'object') return [];
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload.results)) return payload.results;
  if (Array.isArray(payload.items)) return payload.items;
  if (Array.isArray(payload.entries)) return payload.entries;
  if (payload.data) return extractItems(payload.data, depth + 1);
  return [];
}

function parsePayload(result) {
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const blocks = Array.isArray(result.content) ? result.content : [];
  const text = blocks
    .filter((block) => block && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
    .trim();
  if (!text) throw fail('OBJECT_PARSE_ERROR', '上游没有返回可解析的结构化内容');
  const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    return JSON.parse(cleaned);
  } catch {
    throw fail('OBJECT_PARSE_ERROR', '上游文本不是 JSON');
  }
}

function messageOf(error) {
  return error && error.message ? String(error.message) : '未知错误';
}

function upstreamError(detail) {
  const text = optionalText(detail);
  if (/unauthori[sz]ed|forbidden|authentication|401|403/i.test(text)) {
    return fail('OBJECT_AUTH_REQUIRED', text || '上游需要认证');
  }
  return fail('OBJECT_UNAVAILABLE', text || 'search 上游不可用');
}

function mcpErrorText(result) {
  if (!result || !Array.isArray(result.content) || !result.content[0]) return '';
  return optionalText(result.content[0].text);
}

async function callSearch(query, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(SEARCH_SOURCE, { query });
  } catch (error) {
    throw upstreamError(messageOf(error));
  }
  if (!result || result.isError) {
    throw upstreamError(mcpErrorText(result) || 'search 返回错误');
  }
  return extractItems(parsePayload(result), 0);
}

function findItem(items, url) {
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    if (canonicalUrl(pick(item, URL_KEYS)) === url) return item;
  }
  return null;
}

function typeFromKind(kind) {
  const value = optionalText(kind).toLowerCase();
  if (!value) return null;
  if (/news|article|blog|story/.test(value)) return 'news';
  if (/event|conference|meetup|summit/.test(value)) return 'event';
  if (/model/.test(value)) return 'model';
  if (/project|repo|repository|github/.test(value)) return 'project';
  return null;
}

function resolveType(typeHint, kind) {
  return typeHint || typeFromKind(kind);
}

function normalizeItem(item, typeHint) {
  if (!item || typeof item !== 'object') return null;
  const url = canonicalUrl(pick(item, URL_KEYS));
  if (!url) return null;
  const title = optionalText(pick(item, TITLE_KEYS));
  if (!title) return null;
  const kind = pick(item, KIND_KEYS);
  const type = resolveType(typeHint, kind);
  if (!type) return null;
  const data = { type, title, url };
  const summary = optionalText(pick(item, SUMMARY_KEYS));
  if (summary) data.summary = summary;
  const publishedAt = optionalText(pick(item, DATE_KEYS));
  if (publishedAt) data.publishedAt = publishedAt;
  const kindText = optionalText(kind);
  if (kindText) data.kind = kindText;
  return data;
}

export async function resolve(address, options, ctx) {
  const target = parseAddress(address);
  let items = await callSearch(target.title || target.url, ctx);
  let item = findItem(items, target.url);
  if (!item && target.title) {
    items = await callSearch(target.url, ctx);
    item = findItem(items, target.url);
  }
  if (!item) throw fail('OBJECT_NOT_FOUND', '最近 30 天的内容中未找到该地址');
  const data = normalizeItem(item, target.type);
  if (!data) throw fail('OBJECT_PARSE_ERROR', '匹配到的上游记录缺少标题等必要字段');
  return { type: target.type, data };
}

function makeRef(data) {
  const url = encodeURIComponent(data.url);
  const title = encodeURIComponent(data.title);
  return `${ADAPTER_ID}@${data.type}=${url}|${title}`;
}

function resultText(data) {
  return [data.title, data.summary, data.url].filter(Boolean).join(' — ').replace(/\s+/g, ' ').trim();
}

function collectResults(items, limit) {
  const results = [];
  for (const item of items) {
    const data = normalizeItem(item, null);
    if (!data) continue;
    results.push({ ref: makeRef(data), text: resultText(data) });
    if (results.length >= limit) break;
  }
  return results;
}

function normalizeLimit(options) {
  const raw = Number(options && options.recallLimit);
  if (!Number.isFinite(raw) || raw <= 0) return 10;
  return Math.min(Math.floor(raw), 25);
}

function searchErrorKind(error) {
  const code = error && error.code;
  if (code === 'OBJECT_AUTH_REQUIRED') return 'auth';
  if (code === 'OBJECT_PARSE_ERROR') return 'parse';
  if (code === 'OBJECT_INVALID_REF') return 'invalid';
  return 'api';
}

export const engine = {
  id: ENGINE_ID,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'The Token Reporter',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['最近 30 天关于 MCP 的开源项目', '近期 AI 活动和会议', '新发布的开源模型', 'AI 行业重要新闻']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const text = optionalText(query);
      if (!text) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'invalid', message: '查询不能为空' }
        };
      }
      try {
        const items = await callSearch(text, ctx);
        const results = collectResults(items, normalizeLimit(options));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: searchErrorKind(error), message: messageOf(error) }
        };
      }
    }
  }
};
