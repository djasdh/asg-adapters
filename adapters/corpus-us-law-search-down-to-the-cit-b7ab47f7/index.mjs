const ADAPTER_ID = 'corpus-us-law-search-down-to-the-cit-b7ab47f7';
const SOURCE = 'corpus_law_search_us';
const OBJECT = 'law';
const ARRAY_KEYS = ['results', 'result', 'items', 'hits', 'matches', 'provisions', 'laws', 'documents', 'nodes', 'data'];
const CITATION_KEYS = ['citation', 'official_citation', 'citation_text', 'citation_string', 'officialCitation', 'cite', 'reference'];
const TITLE_KEYS = ['title', 'heading', 'name', 'short_title', 'document_title'];
const TEXT_KEYS = ['snippet', 'summary', 'excerpt', 'text', 'content', 'quote', 'highlight', 'body', 'passage'];

function isObject(value) {
  return value !== null && typeof value === 'object';
}

function nonEmpty(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function clean(value) {
  return nonEmpty(value) ? value.replace(/\s+/g, ' ').trim() : '';
}

function pick(object, keys) {
  for (const key of keys) {
    if (nonEmpty(object[key])) return object[key];
  }
  return '';
}

function responseText(response) {
  const parts = Array.isArray(response?.content) ? response.content : [];
  return parts
    .filter((part) => part?.type === 'text' && nonEmpty(part.text))
    .map((part) => part.text)
    .join('\n');
}

function upstreamMessage(response) {
  return clean(responseText(response)) || '上游 MCP 返回错误';
}

function payloadOf(response) {
  if (isObject(response.structuredContent)) return response.structuredContent;
  const text = responseText(response);
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function findItems(value, depth = 0) {
  if (Array.isArray(value)) return value;
  if (!isObject(value) || depth > 3) return [];
  const key = ARRAY_KEYS.find((name) => Array.isArray(value[name]));
  if (key) return value[key];
  for (const name of ARRAY_KEYS) {
    const found = findItems(value[name], depth + 1);
    if (found.length > 0) return found;
  }
  return [];
}

function itemsOf(data) {
  const items = findItems(data);
  if (items.length > 0) return items;
  return isObject(data) ? [data] : [];
}

function candidateFrom(raw) {
  if (!isObject(raw)) return null;
  const citation = clean(pick(raw, CITATION_KEYS));
  if (!citation) return null;
  return {
    citation,
    title: clean(pick(raw, TITLE_KEYS)),
    snippet: clean(pick(raw, TEXT_KEYS)),
  };
}

function candidatesOf(data) {
  return itemsOf(data).map(candidateFrom).filter(Boolean);
}

function uniqueByCitation(candidates) {
  const seen = new Set();
  return candidates.filter((item) => {
    const key = item.citation.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function limitOf(options, fallback) {
  const requested = options?.recallLimit;
  return Number.isInteger(requested) && requested > 0 ? Math.min(requested, fallback) : fallback;
}

function encodeRef(citation) {
  return `${ADAPTER_ID}@${OBJECT}=${encodeURIComponent(citation)}`;
}

function lineOf(candidate) {
  return [candidate.citation, candidate.title, candidate.snippet].filter(Boolean).join(' — ');
}

function normalized(citation) {
  return citation.replace(/\s+/g, ' ').trim().toLowerCase();
}

function invalidRef() {
  return Object.assign(new Error('无效的法律引注地址'), { code: 'OBJECT_INVALID_REF' });
}

function decodeCitation(raw) {
  try {
    const value = decodeURIComponent(raw).trim();
    if (value) return value;
  } catch {
    // 统一在下方报地址错误。
  }
  throw invalidRef();
}

async function callSearch(query, ctx) {
  let response;
  try {
    response = await ctx.mcp.call(SOURCE, { query });
  } catch (error) {
    throw new Error(`上游请求失败：${error?.message || '未知错误'}`);
  }
  if (!response || response.isError) {
    throw new Error(`上游检索失败：${upstreamMessage(response)}`);
  }
  return payloadOf(response);
}

export async function resolve(address, _context, ctx) {
  const match = /^law=(.+)$/.exec(address);
  if (!match) throw invalidRef();
  const citation = decodeCitation(match[1]);
  const data = await callSearch(citation, ctx);
  const candidates = candidatesOf(data);
  const wanted = normalized(citation);
  const found = candidates.find((item) => normalized(item.citation) === wanted);
  if (!found) {
    throw Object.assign(new Error(`未找到引注对应的条文：${citation}`), { code: 'OBJECT_NOT_FOUND' });
  }
  return {
    type: OBJECT,
    data: {
      citation: found.citation,
      title: found.title || null,
      snippet: found.snippet || null,
    },
  };
}

export const engine = {
  id: 'gateway.search:corpus_law_us',
  group: 'gateway.search',
  name: 'corpus_law',
  displayName: 'Corpus 美国法律检索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['Tucson food truck zoning', '42 U.S.C. § 1983'],
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        if (!nonEmpty(query)) throw new Error('查询不能为空');
        const data = await callSearch(query.trim(), ctx);
        const candidates = uniqueByCitation(candidatesOf(data));
        if (candidates.length === 0) throw new Error('上游结果中没有可定位的官方引注');
        const selected = candidates.slice(0, limitOf(options, candidates.length));
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: selected.map((item) => ({ ref: encodeRef(item.citation), text: lineOf(item) })),
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || '检索失败' },
        };
      }
    },
  },
};
