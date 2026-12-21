const ADAPTER_ID = 'nodemaven-serpmaven-0053c7db';
const TOOL_NAME = 'google_search';
const MAX_PAGES = 3;
const RESULTS_PER_PAGE = 10;
const MAX_POSITION = MAX_PAGES * RESULTS_PER_PAGE;
const DEFAULT_RECALL = 10;

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function throwIfAborted(signal) {
  if (signal && signal.aborted) {
    const error = new Error('操作已取消');
    error.name = 'AbortError';
    throw error;
  }
}

function normalizeQuery(value) {
  if (typeof value !== 'string') {
    throw new Error('查询词必须是字符串');
  }
  const query = value.trim();
  if (!query) {
    throw new Error('查询词不能为空');
  }
  return query;
}

function clampRecall(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return DEFAULT_RECALL;
  }
  return Math.max(1, Math.min(MAX_POSITION, Math.floor(number)));
}

function buildRef(query, position) {
  return `${ADAPTER_ID}@search-result?q=${encodeURIComponent(query)}&p=${position}`;
}

function decodeRef(address) {
  const text = typeof address === 'string' ? address : '';
  const match = /^search-result\?q=([^&]+)&p=([1-9]\d*)$/.exec(text);
  if (!match) {
    throw invalidRef('搜索结果的地址格式无效');
  }
  let query;
  try {
    query = decodeURIComponent(match[1]);
  } catch (error) {
    throw invalidRef('搜索结果的查询词编码无效');
  }
  const position = Number(match[2]);
  if (!query.trim() || !Number.isInteger(position) || position > MAX_POSITION) {
    throw invalidRef('搜索结果地址中的查询词或序号无效');
  }
  return { query, position };
}

function extractText(result) {
  const content = result && Array.isArray(result.content) ? result.content : [];
  const part = content.find((item) => item && item.type === 'text' && typeof item.text === 'string');
  return part ? part.text : '';
}

function parseSearchResult(result) {
  if (!result) {
    throw new Error('上游搜索未返回响应');
  }
  if (result.isError) {
    throw new Error(extractText(result) || '上游搜索失败');
  }
  const text = extractText(result);
  if (!text) {
    throw new Error('上游搜索响应中没有文本内容');
  }
  let body;
  try {
    body = JSON.parse(text);
  } catch (error) {
    throw new Error('上游搜索响应不是合法 JSON');
  }
  if (!body || !Array.isArray(body.results)) {
    throw new Error('上游搜索响应缺少 results 数组');
  }
  return body;
}

async function callGoogle(query, pages, ctx, signal) {
  throwIfAborted(signal);
  const result = await ctx.mcp.call(TOOL_NAME, { query, pages });
  throwIfAborted(signal);
  return parseSearchResult(result);
}

function oneLine(value) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
}

function resultLine(result) {
  const title = oneLine(result.title) || '（无标题）';
  const where = oneLine(result.link) || (result.site ? `site:${oneLine(result.site)}` : '');
  const snippet = oneLine(result.snippet);
  return [`#${result.position}`, title, where, snippet].filter(Boolean).join(' | ');
}

function isUsableHit(result) {
  return Boolean(result && Number.isInteger(result.position) && result.position > 0);
}

function toRecord(result, query) {
  const record = { query, position: result.position };
  for (const key of ['title', 'link', 'snippet', 'site']) {
    const value = result[key];
    if (typeof value === 'string' && value.length > 0) {
      record[key] = value;
    }
  }
  return record;
}

function errorMessage(error) {
  if (error && error.name === 'AbortError') {
    return '搜索已取消';
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return String(error || '未知错误');
}

export async function resolve(address, options, ctx) {
  const { query, position } = decodeRef(address);
  const signal = options && options.signal;
  const pages = Math.min(MAX_PAGES, Math.ceil(position / RESULTS_PER_PAGE));
  const body = await callGoogle(query, pages, ctx, signal);
  const hit = body.results.find((item) => item && item.position === position);
  if (!hit) {
    throw Object.assign(new Error(`查询“${query}”中不存在序号为 ${position} 的结果`), {
      code: 'OBJECT_NOT_FOUND'
    });
  }
  return { type: 'search-result', data: toRecord(hit, query) };
}

export const engine = {
  id: 'gateway.search:nodemaven-serpmaven-0053c7db',
  group: 'gateway.search',
  name: 'nodemaven-serpmaven-0053c7db',
  displayName: 'SERP Maven Google 搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'model context protocol specification',
        'NodeMaven proxy documentation'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    async search(rawQuery, options, ctx) {
      const started = Date.now();
      try {
        const signal = options && options.signal;
        throwIfAborted(signal);
        const query = normalizeQuery(rawQuery);
        const limit = clampRecall(options && options.recallLimit);
        const pages = Math.min(MAX_PAGES, Math.ceil(limit / RESULTS_PER_PAGE));
        const body = await callGoogle(query, pages, ctx, signal);
        const hits = body.results.filter(isUsableHit).slice(0, limit);
        const results = hits.map((result) => ({
          ref: buildRef(query, result.position),
          text: resultLine(result)
        }));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: errorMessage(error) }
        };
      }
    }
  }
};
