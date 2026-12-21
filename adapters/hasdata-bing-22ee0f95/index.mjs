const TOOL = 'hasdata_bing_serp_getSearchResults';
const OBJECT_TYPE = 'search-result';

function adapterError(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function invalidRef() {
  return adapterError('无效的搜索结果地址', 'OBJECT_INVALID_REF');
}

function parseAddress(address) {
  const match = /^search-result=(.+):([1-9]\d*)$/.exec(address);
  if (!match) throw invalidRef();

  let query;
  try {
    query = decodeURIComponent(match[1]);
  } catch {
    throw invalidRef();
  }

  if (!query.trim()) throw invalidRef();

  const index = Number(match[2]);
  if (!Number.isSafeInteger(index)) throw invalidRef();

  return { query: query.trim(), index };
}

function readPayload(response) {
  if (response && response.isError) {
    throw new Error('上游 Bing 搜索调用失败');
  }

  const structured = response && response.structuredContent;
  if (structured && typeof structured === 'object') return structured;

  const content = Array.isArray(response?.content) ? response.content : [];
  const textPart = content.find(
    (part) => part && part.type === 'text' && typeof part.text === 'string'
  );
  if (!textPart) throw new Error('上游响应缺少搜索数据');

  try {
    return JSON.parse(textPart.text);
  } catch {
    throw new Error('上游响应不是有效的 JSON');
  }
}

function findRawResults(payload) {
  const containers = [payload, payload?.data, payload?.result];
  const keys = ['organic_results', 'organicResults', 'results', 'items'];

  for (const container of containers) {
    if (!container || typeof container !== 'object') continue;
    for (const key of keys) {
      if (Array.isArray(container[key])) return container[key];
    }
  }

  throw new Error('上游响应中未找到自然搜索结果');
}

function textOf(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function firstText(...values) {
  for (const value of values) {
    const text = textOf(value);
    if (text) return text;
  }
  return '';
}

function normalizedPosition(raw, index) {
  const position = Number(raw.position);
  return Number.isInteger(position) && position > 0 ? position : index + 1;
}

function normalizeResult(raw, index) {
  if (!raw || typeof raw !== 'object') return null;

  const url = firstText(raw.url, raw.link);
  if (!url) return null;

  return {
    title: firstText(raw.title) || url,
    url,
    snippet: firstText(raw.snippet, raw.description),
    displayedUrl: firstText(raw.displayedUrl, raw.displayed_url) || url,
    position: normalizedPosition(raw, index)
  };
}

function collectResults(rawResults) {
  const results = [];
  for (let index = 0; index < rawResults.length; index += 1) {
    const result = normalizeResult(rawResults[index], index);
    if (result) results.push(result);
  }
  return results;
}

async function fetchResults(ctx, query) {
  const response = await ctx.mcp.call(TOOL, { query });
  const payload = readPayload(response);
  return collectResults(findRawResults(payload));
}

function formatResult(result) {
  return [result.title, result.snippet, result.url]
    .filter(Boolean)
    .join(' | ')
    .replace(/\s+/g, ' ')
    .trim();
}

function resultLimit(options) {
  const value = Number(options?.recallLimit);
  if (!Number.isFinite(value) || value <= 0) return 10;
  return Math.min(Math.floor(value), 50);
}

export async function resolve(address, { signal, version }, ctx) {
  const { query, index } = parseAddress(address);
  const results = await fetchResults(ctx, query);

  if (index > results.length) {
    throw adapterError('未找到该搜索结果', 'OBJECT_NOT_FOUND');
  }

  return { type: OBJECT_TYPE, data: results[index - 1] };
}

export const engine = {
  id: 'gateway.search:hasdata-bing-22ee0f95',
  group: 'gateway.search',
  name: 'hasdata-bing-22ee0f95',
  displayName: 'HasData Bing',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['python web scraping tutorials']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      try {
        const normalizedQuery = String(query ?? '').trim();
        if (!normalizedQuery) throw new Error('查询词不能为空');

        const results = await fetchResults(ctx, normalizedQuery);
        const items = results.slice(0, resultLimit(options)).map((result, index) => ({
          ref: `search-result=${encodeURIComponent(normalizedQuery)}:${index + 1}`,
          text: formatResult(result)
        }));

        return {
          ok: true,
          latencyMs: Date.now() - startedAt,
          results: items
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: {
            kind: 'api',
            message: error?.message || 'Bing 搜索失败'
          }
        };
      }
    }
  }
};
