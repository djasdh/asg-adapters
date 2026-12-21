const PREFIX = 'search-for-and-paid-x402-apis-13927d32';
const SOURCE = 'llorm_trust_services';

function adapterError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readText(result) {
  if (!Array.isArray(result?.content)) return '';
  const part = result.content.find((item) => item?.type === 'text' && typeof item.text === 'string');
  return part ? part.text : '';
}

function decodeResult(result) {
  if (result.structuredContent != null) return result.structuredContent;
  const text = readText(result);
  if (!text) throw adapterError('上游未返回可解析内容', 'UPSTREAM_INVALID_RESPONSE');
  try {
    return JSON.parse(text);
  } catch {
    throw adapterError('上游返回内容不是 JSON', 'UPSTREAM_INVALID_RESPONSE');
  }
}

function findArray(value) {
  for (const key of ['results', 'services', 'items', 'records', 'data']) {
    if (Array.isArray(value[key])) return value[key];
  }
  return null;
}

function extractItems(payload) {
  if (Array.isArray(payload)) return payload.filter(isRecord);
  if (!isRecord(payload)) return [];
  const direct = findArray(payload);
  if (direct) return direct.filter(isRecord);
  return isRecord(payload.data) ? (findArray(payload.data) ?? []).filter(isRecord) : [];
}

async function searchUpstream(query, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(SOURCE, { query });
  } catch (error) {
    throw adapterError(`上游调用失败: ${error?.message ?? String(error)}`, 'UPSTREAM_ERROR');
  }
  if (result?.isError) {
    throw adapterError(readText(result) || '上游搜索失败', 'UPSTREAM_ERROR');
  }
  const payload = decodeResult(result);
  return { payload, items: extractItems(payload) };
}

function parseAddress(address) {
  const match = /^(api|task)=(.+)$/.exec(String(address));
  if (!match) throw adapterError('未知地址，应为 api=<编码URL> 或 task=<编码查询>', 'OBJECT_INVALID_REF');
  let value;
  try {
    value = decodeURIComponent(match[2]).trim();
  } catch {
    throw adapterError('地址编码无效', 'OBJECT_INVALID_REF');
  }
  if (!value) throw adapterError('地址不能为空', 'OBJECT_INVALID_REF');
  return { kind: match[1], value };
}

function canonicalUrl(value) {
  try {
    const url = new URL(value);
    url.hash = '';
    return url.href.replace(/\/+$/, '');
  } catch {
    return value.trim().replace(/\/+$/, '');
  }
}

function apiRef(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  return `${PREFIX}@api=${encodeURIComponent(value.trim())}`;
}

function summarize(item) {
  const visible = Object.fromEntries(
    Object.entries(item).filter(([key]) => !/token|feedback/i.test(key))
  );
  return JSON.stringify(visible).replace(/\s+/g, ' ').slice(0, 900);
}

function recallLimit(value) {
  const limit = Number(value);
  if (!Number.isFinite(limit) || limit <= 0) return 8;
  return Math.min(Math.floor(limit), 25);
}

export async function resolve(address, _context, ctx) {
  const { kind, value } = parseAddress(address);
  const { items } = await searchUpstream(value, ctx);
  if (kind === 'task') {
    return { type: 'task', data: { query: value, count: items.length, results: items } };
  }
  const wanted = canonicalUrl(value);
  const hit = items.find((item) => typeof item.url === 'string' && canonicalUrl(item.url) === wanted);
  if (!hit) throw adapterError(`未找到匹配服务: ${value}`, 'OBJECT_NOT_FOUND');
  return { type: 'api', data: hit };
}

export const engine = {
  id: 'gateway.search:search-for-and-paid-x402-apis-13927d32',
  group: 'gateway.search',
  name: 'agent-trust-search',
  displayName: '付费 x402 API 与 MCP 服务搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['current weather for a city', 'find an MCP server without login']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const { items } = await searchUpstream(String(query ?? '').trim(), ctx);
        const limit = recallLimit(options?.recallLimit);
        const results = [];
        for (const item of items) {
          if (results.length >= limit) break;
          const ref = apiRef(item.url);
          if (ref) results.push({ ref, text: summarize(item) });
        }
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message ?? String(error) }
        };
      }
    }
  }
};
