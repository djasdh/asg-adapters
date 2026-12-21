const ADAPTER = 'agentapigate-real-time-google-serp-n-fb38a7c5';
const SOURCE_SCHEMA = 'apg_get_endpoint_schema';
const SOURCE_CALL = 'apg_call_endpoint';
const WEB_ENDPOINT = 'search.google.web';
const MAX_POSITION = 50;
const MAX_QUERY_LENGTH = 256;
const RESULT_KEYS = [
  'results',
  'items',
  'organic_results',
  'organicResults',
  'web_results',
  'webResults',
  'data',
  'result',
  'documents',
  'hits',
  'records',
  'list'
];

function invalidRef(message = '无法解析的 AgentAPIGate 对象地址') {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function contentText(content) {
  if (!Array.isArray(content)) return '';
  return content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function tryParseJson(text) {
  if (typeof text !== 'string') return undefined;
  const trimmed = text.trim();
  const unfenced = trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  for (const candidate of [trimmed, unfenced]) {
    if (!candidate) continue;
    try {
      return JSON.parse(candidate);
    } catch {
      // 尝试下一个候选文本
    }
  }
  return undefined;
}

function readContent(result) {
  if (result.structuredContent != null) return result.structuredContent;
  const text = contentText(result.content);
  const parsed = tryParseJson(text);
  if (parsed !== undefined) return parsed;
  return { text };
}

function errorText(value) {
  if (value instanceof Error) return value.message;
  if (typeof value === 'string') return value;
  return '';
}

function upstreamMessage(value) {
  if (value && value.isError) {
    const text = contentText(value.content).trim();
    return text || 'AgentAPIGate 上游返回错误';
  }
  return errorText(value).trim() || 'AgentAPIGate 上游调用失败';
}

function errorCode(message) {
  if (/missing.*api.?key|api.?key|unauthori[sz]ed|forbidden|invalid.*(?:token|key)|\b401\b|\b403\b/i.test(message)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/not.?found|unknown endpoint|no such endpoint|\b404\b/i.test(message)) {
    return 'OBJECT_NOT_FOUND';
  }
  return undefined;
}

function upstreamError(value) {
  const message = upstreamMessage(value);
  return Object.assign(new Error(message), { code: errorCode(message) });
}

async function callUpstream(ctx, source, args) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    throw upstreamError(error);
  }
  if (!result) throw new Error('AgentAPIGate 上游未返回结果');
  if (result.isError) throw upstreamError(result);
  return readContent(result);
}

function pickArray(object) {
  for (const key of RESULT_KEYS) {
    if (Array.isArray(object[key])) return object[key];
  }
  return null;
}

function findItems(value, depth = 0) {
  if (Array.isArray(value)) return value;
  if (!isObject(value) || depth > 3) return null;
  const direct = pickArray(value);
  if (direct) return direct;
  for (const key of RESULT_KEYS) {
    const found = findItems(value[key], depth + 1);
    if (found) return found;
  }
  return null;
}

function firstString(object, keys) {
  for (const key of keys) {
    const value = object[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function normalizeSearchItem(item, position, query) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  const url = firstString(item, ['url', 'link', 'href', 'source_url', 'sourceUrl']);
  if (!url) return null;
  const title = firstString(item, ['title', 'name', 'headline']) || url;
  const snippet = firstString(item, ['snippet', 'description', 'content', 'summary', 'text', 'markdown']);
  return { query, position, title, url, snippet, endpoint: WEB_ENDPOINT };
}

function normalizeQuery(query) {
  if (typeof query !== 'string') return '';
  const clean = query.replace(/\s+/g, ' ').trim();
  if (!clean || clean.length > MAX_QUERY_LENGTH) return '';
  return clean;
}

function decodeQuery(token) {
  const query = Buffer.from(token, 'base64url').toString('utf8');
  if (query.length < 1 || query.length > MAX_QUERY_LENGTH) return '';
  if (Buffer.from(query, 'utf8').toString('base64url') !== token) return '';
  return query;
}

function parseSearchRef(rest) {
  const match = /^([A-Za-z0-9_-]{1,400})\.([1-9]\d?)$/.exec(rest);
  if (!match) throw invalidRef('搜索结果地址格式无效');
  const position = Number(match[2]);
  if (position > MAX_POSITION) throw invalidRef('搜索结果地址超出范围');
  const query = decodeQuery(match[1]);
  if (!query) throw invalidRef('搜索结果地址中的查询词无效');
  return { query, position };
}

function makeResultRef(query, position) {
  const token = Buffer.from(query, 'utf8').toString('base64url');
  return `${ADAPTER}@search-result=${token}.${position}`;
}

function formatResult(data) {
  const parts = [data.title];
  if (data.snippet) parts.push(data.snippet);
  parts.push(data.url);
  return parts.join(' · ').replace(/\s+/g, ' ');
}

function searchLimit(recallLimit) {
  const value = Number(recallLimit);
  if (!Number.isFinite(value) || value < 1) return 10;
  return Math.min(Math.floor(value), MAX_POSITION);
}

async function searchGoogle(ctx, query, limit) {
  const payload = await callUpstream(ctx, SOURCE_CALL, {
    endpoint_id: WEB_ENDPOINT,
    params: { q: query, limit },
    format: 'json'
  });
  const items = findItems(payload);
  if (!items) throw new Error('search.google.web 的 JSON 响应中未找到结果数组');
  return items;
}

async function resolveApi(id, ctx) {
  const endpointId = id.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(endpointId)) {
    throw invalidRef('无效的上游端点 ID');
  }
  const data = await callUpstream(ctx, SOURCE_SCHEMA, { endpoint_id: endpointId });
  if (!isObject(data)) throw new Error('上游端点 Schema 响应格式异常');
  return { type: 'api', data };
}

async function resolveSearchResult(rest, ctx) {
  const { query, position } = parseSearchRef(rest);
  const items = await searchGoogle(ctx, query, position);
  const data = normalizeSearchItem(items[position - 1], position, query);
  if (!data) {
    throw Object.assign(new Error('该搜索结果位置不存在或没有可用的 URL'), {
      code: 'OBJECT_NOT_FOUND'
    });
  }
  return { type: 'search-result', data };
}

export async function resolve(address, { signal }, ctx) {
  if (signal?.aborted) throw new Error('请求已取消');
  if (typeof address !== 'string') throw invalidRef();
  const separator = address.indexOf('=');
  if (separator < 1) throw invalidRef();
  const type = address.slice(0, separator);
  const rest = address.slice(separator + 1);
  if (type === 'api') return resolveApi(rest, ctx);
  if (type === 'search-result') return resolveSearchResult(rest, ctx);
  throw invalidRef();
}

export const engine = {
  id: 'gateway.search:agentapigate-real-time-google-serp-n-fb38a7c5',
  group: 'gateway.search',
  name: 'agentapigate-google-web',
  displayName: 'AgentAPIGate Google 网页搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['MCP servers', 'AgentAPIGate documentation']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        if (options?.signal?.aborted) throw new Error('请求已取消');
        const clean = normalizeQuery(query);
        if (!clean) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'api', message: '查询词不能为空且不能超过 256 个字符' }
          };
        }
        const limit = searchLimit(options?.recallLimit);
        const items = await searchGoogle(ctx, clean, limit);
        const results = [];
        items.slice(0, limit).forEach((item, index) => {
          const position = index + 1;
          const data = normalizeSearchItem(item, position, clean);
          if (data) {
            results.push({
              ref: makeResultRef(clean, position),
              text: formatResult(data)
            });
          }
        });
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error.message || 'AgentAPIGate 检索失败' }
        };
      }
    }
  }
};
