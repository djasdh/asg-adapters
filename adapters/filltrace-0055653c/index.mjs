const PREFIX = 'filltrace@';
const SEARCH_KEYS = ['markets', 'results', 'items', 'data'];
const ID_KEYS = ['market_id', 'marketId', 'id', 'condition_id', 'conditionId', 'slug'];
const TITLE_KEYS = ['question', 'title', 'name', 'slug', 'market_id', 'marketId', 'id'];

function fail(message, code) {
  throw Object.assign(new Error(message), { code });
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function oneLine(value) {
  return String(value).replace(/\s+/g, ' ').trim().slice(0, 800);
}

function textContent(result) {
  const part = Array.isArray(result?.content)
    ? result.content.find((item) => item?.type === 'text' && typeof item.text === 'string')
    : null;
  return part?.text;
}

function throwUpstream(result) {
  const message = textContent(result) || '上游工具返回错误';
  const missing = /not\s*found|no such|unknown market|invalid outcome/i.test(message);
  fail(message, missing ? 'OBJECT_NOT_FOUND' : 'UPSTREAM_ERROR');
}

function structuredPayload(result) {
  const value = result?.structuredContent;
  if (value === undefined || value === null) return undefined;
  if (isRecord(value) && Object.keys(value).length === 0) return undefined;
  return value;
}

function parseText(text) {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function payload(result) {
  if (result?.isError) throwUpstream(result);
  const structured = structuredPayload(result);
  if (structured !== undefined) return structured;
  const text = textContent(result);
  if (typeof text !== 'string' || !text.trim()) {
    fail('上游返回空响应', 'UPSTREAM_INVALID_RESPONSE');
  }
  return parseText(text);
}

function asObject(value) {
  if (!isRecord(value) || Object.keys(value).length === 0) {
    fail('上游未返回可用的对象数据', 'UPSTREAM_INVALID_RESPONSE');
  }
  return value;
}

function parseShares(raw) {
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) fail('shares 必须为正数');
  return value;
}

function parseBookRef(rest) {
  const match = /^([A-Za-z0-9_.-]+):([01])$/.exec(rest);
  if (!match) fail('book 地址应为 <marketId>:<outcomeIndex>');
  return { market_id: match[1], outcome_index: Number(match[2]) };
}

function parseOrderRef(rest) {
  const match = /^([A-Za-z0-9_.-]+):([01]):(BUY|SELL):(\d+(?:\.\d+)?)$/.exec(rest);
  if (!match) fail('order 地址应为 <marketId>:<outcomeIndex>:<BUY|SELL>:<shares>');
  return {
    market_id: match[1],
    outcome_index: Number(match[2]),
    side: match[3],
    shares: parseShares(match[4])
  };
}

function parsePriceRef(rest) {
  const match = /^([A-Za-z0-9_.-]+):([01]):(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(rest);
  if (!match) fail('price 地址应为 <marketId>:<outcomeIndex>:<shares>:<limitPrice>');
  const limit = Number(match[4]);
  if (!Number.isFinite(limit) || limit <= 0 || limit >= 1) {
    fail('limitPrice 必须在 0 与 1 之间');
  }
  return {
    market_id: match[1],
    outcome_index: Number(match[2]),
    shares: parseShares(match[3]),
    limit_price: limit
  };
}

async function fetchBook(args, ctx) {
  return asObject(payload(await ctx.mcp.call('filltrace_inspect_depth', args)));
}

async function fetchOrder(args, ctx) {
  return asObject(payload(await ctx.mcp.call('filltrace_audit_execution_cost', args)));
}

async function fetchPrice(args, ctx) {
  return asObject(payload(await ctx.mcp.call('filltrace_review_price_limit', args)));
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') fail('未知地址', 'OBJECT_INVALID_REF');
  const separator = address.indexOf('=');
  if (separator < 1) fail('未知地址', 'OBJECT_INVALID_REF');
  const type = address.slice(0, separator);
  const rest = address.slice(separator + 1);
  if (type === 'book') return { type, data: await fetchBook(parseBookRef(rest), ctx) };
  if (type === 'order') return { type, data: await fetchOrder(parseOrderRef(rest), ctx) };
  if (type === 'price') return { type, data: await fetchPrice(parsePriceRef(rest), ctx) };
  fail('未知对象类型', 'OBJECT_INVALID_REF');
}

function normalizeQuery(query) {
  const value = typeof query === 'string' ? oneLine(query) : '';
  if (!value) fail('搜索词不能为空', 'SEARCH_INVALID_QUERY');
  return value;
}

function normalizeLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 10;
  return Math.max(1, Math.min(20, Math.floor(number)));
}

function nestedItems(candidate) {
  if (Array.isArray(candidate)) return candidate;
  return isRecord(candidate) && Array.isArray(candidate.items) ? candidate.items : null;
}

function extractItems(value) {
  if (Array.isArray(value)) return value;
  if (!isRecord(value)) fail('搜索响应格式无法识别', 'UPSTREAM_INVALID_RESPONSE');
  for (const key of SEARCH_KEYS) {
    const items = nestedItems(value[key]);
    if (items) return items;
  }
  fail('搜索响应中未找到结果数组', 'UPSTREAM_INVALID_RESPONSE');
}

function validId(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return /^[A-Za-z0-9_.-]+$/.test(text) ? text : null;
}

function marketIdOf(item) {
  if (!isRecord(item)) return null;
  for (const key of ID_KEYS) {
    const id = validId(item[key]);
    if (id) return id;
  }
  return null;
}

function itemTitle(item) {
  for (const key of TITLE_KEYS) {
    const value = item[key];
    if (typeof value === 'string' && value.trim()) return oneLine(value);
  }
  return oneLine(JSON.stringify(item));
}

function toSearchResults(value) {
  const items = extractItems(value);
  const results = [];
  for (const item of items) {
    const id = marketIdOf(item);
    if (!id) continue;
    results.push({
      ref: `${PREFIX}book=${id}:0`,
      text: `${itemTitle(item)}（outcome 0）`
    });
  }
  if (items.length > 0 && results.length === 0) {
    fail('搜索结果缺少可用市场标识', 'UPSTREAM_INVALID_RESPONSE');
  }
  return results;
}

function errorMessage(error) {
  const message = error instanceof Error ? error.message : String(error);
  return oneLine(message) || '搜索失败';
}

export const engine = {
  id: 'gateway.search:filltrace-0055653c',
  group: 'gateway.search',
  name: 'filltrace-0055653c',
  displayName: 'Filltrace 市场搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['bitcoin', 'US election', 'artificial intelligence']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const args = { query: normalizeQuery(query), limit: normalizeLimit(options?.recallLimit) };
        const value = payload(await ctx.mcp.call('filltrace_search_markets', args));
        return { ok: true, latencyMs: Date.now() - started, results: toSearchResults(value) };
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
