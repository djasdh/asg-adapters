const ADAPTER_ID = 'timeline-trips-places-a77a7624';
const TOOL_LOCATION = 'get_current_location';
const TOOL_PLACES = 'list_saved_places';
const TOOL_SEARCH = 'search_visits';
const AUTH_PATTERN = /(auth|oauth|sign[\s-]?in|log[\s-]?in|login|unauthori[sz]ed|not connected)/i;

function invalidRef(message = '无效的 Timeline 地址') {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function extractText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content
    .filter((item) => item && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n')
    .trim();
  if (text) return text;
  if (result?.structuredContent !== undefined) {
    return JSON.stringify(result.structuredContent);
  }
  return '';
}

function upstreamError(result) {
  const text = extractText(result);
  const message = text || '上游 Timeline 工具返回错误';
  const code = AUTH_PATTERN.test(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_READ_FAILED';
  return Object.assign(new Error(message.slice(0, 500)), { code });
}

async function callText(tool, args, ctx) {
  const result = await ctx.mcp.call(tool, args);
  if (!result || result.isError) throw upstreamError(result);
  const text = extractText(result);
  if (!text) throw new Error('上游 Timeline 未返回文本内容');
  return text;
}

function oneLine(text) {
  return text.replace(/\s+/g, ' ').trim();
}

function parseEventQuery(address) {
  const match = /^event=(.+)$/.exec(address);
  if (!match) throw invalidRef();
  let query;
  try {
    query = decodeURIComponent(match[1]);
  } catch {
    throw invalidRef('event 地址中的查询词 URL 编码无效');
  }
  query = query.trim();
  if (!query) throw invalidRef('event 地址缺少查询词');
  return query;
}

async function resolveEvent(address, ctx) {
  const query = parseEventQuery(address);
  const text = await callText(TOOL_SEARCH, { query, limit: 20 }, ctx);
  return { type: 'event', data: { query, text } };
}

export async function resolve(address, { signal, version } = {}, ctx) {
  if (typeof address !== 'string') throw invalidRef();
  if (address === 'location=current') {
    const text = await callText(TOOL_LOCATION, {}, ctx);
    return { type: 'location', data: { text } };
  }
  if (address === 'place=saved') {
    const text = await callText(TOOL_PLACES, {}, ctx);
    return { type: 'place', data: { text } };
  }
  if (address.startsWith('event=')) return resolveEvent(address, ctx);
  throw invalidRef();
}

function resultLimit(options) {
  const requested = Number(options?.recallLimit);
  return Number.isInteger(requested) && requested > 0 ? Math.min(requested, 50) : 10;
}

async function search(query, options, ctx) {
  const startedAt = Date.now();
  const normalized = typeof query === 'string' ? query.trim() : '';
  if (!normalized) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: { kind: 'api', message: '查询词不能为空' }
    };
  }
  try {
    const raw = await callText(
      TOOL_SEARCH,
      { query: normalized, limit: resultLimit(options) },
      ctx
    );
    const text = oneLine(raw);
    if (!text) throw new Error('上游未返回可展示的搜索结果');
    return {
      ok: true,
      latencyMs: Date.now() - startedAt,
      results: [
        {
          ref: `${ADAPTER_ID}@event=${encodeURIComponent(normalized)}`,
          text
        }
      ]
    };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: { kind: 'api', message: error?.message || 'Timeline 搜索失败' }
    };
  }
}

export const engine = {
  id: 'gateway.search:timeline-trips-places-a77a7624',
  group: 'gateway.search',
  name: 'timeline-trips-places-a77a7624',
  displayName: 'Timeline 访问记录搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Blue Bottle Coffee', 'Gym', 'coffee shop']
    }
  ],
  runtime: { kind: 'search', search }
};
