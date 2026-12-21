const ADAPTER_ID = 'mycelium-emissions-database-3a6f5ada';
const REF_PREFIX = `${ADAPTER_ID}@`;
const SEARCH_ENGINE_ID = `gateway.search:${ADAPTER_ID}`;

const LIST_KEYS = ['results', 'companies', 'entities', 'items', 'matches', 'data'];

function invalidRef(message = '未知地址') {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function decodePart(value) {
  try {
    const decoded = decodeURIComponent(value);
    if (!decoded.trim()) throw new Error('empty');
    return decoded;
  } catch {
    throw invalidRef('地址编码无效');
  }
}

function textOf(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .map((part) => (part && typeof part.text === 'string' ? part.text : ''))
    .join('\n');
}

function upstreamError(result) {
  const message = textOf(result).trim() || '上游工具返回错误';
  const error = new Error(message);
  if (/not\s*found|no\s+(company|entity|match)|unknown\s+(company|entity)/i.test(message)) {
    error.code = 'OBJECT_NOT_FOUND';
  }
  return error;
}

function readPayload(result) {
  if (!result) throw new Error('上游无响应');
  if (result.isError) throw upstreamError(result);
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = textOf(result).trim();
  if (!text) throw new Error('上游响应为空');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function callUpstream(tool, args, ctx, signal) {
  const result = await ctx.mcp.call(tool, args, { signal });
  return readPayload(result);
}

function rowsOf(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === 'object') {
    for (const key of LIST_KEYS) {
      if (Array.isArray(payload[key])) return payload[key];
    }
  }
  throw new Error('上游响应中未找到公司列表');
}

function slugOf(row) {
  const slug = row && typeof row === 'object' ? row.slug : null;
  if (typeof slug !== 'string' || !slug.trim()) {
    throw new Error('上游公司记录缺少 slug');
  }
  return slug.trim();
}

function companyResult(row) {
  const slug = slugOf(row);
  return {
    ref: `${REF_PREFIX}company=${encodeURIComponent(slug)}`,
    text: JSON.stringify(row),
  };
}

function clampLimit(value, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return fallback;
  return Math.min(25, Math.trunc(number));
}

function parseCompany(address) {
  const match = /^company=(.+)$/.exec(address);
  if (!match) throw invalidRef();
  return { type: 'company', entity: decodePart(match[1]) };
}

function parseEmission(address) {
  const match = /^emission=(.+):(\d{4})$/.exec(address);
  if (!match) throw invalidRef();
  return {
    type: 'emission',
    entity: decodePart(match[1]),
    year: Number(match[2]),
  };
}

function parseLimit(raw) {
  if (raw === null) return undefined;
  if (!/^\d+$/.test(raw)) throw invalidRef('limit 无效');
  const number = Number(raw);
  if (number < 1 || number > 25) throw invalidRef('limit 需在 1-25 之间');
  return number;
}

function assertOnlyDatabaseKeys(params) {
  for (const key of params.keys()) {
    if (!['query', 'country', 'limit'].includes(key)) {
      throw invalidRef(`未知参数: ${key}`);
    }
  }
}

function parseDatabase(address) {
  if (!address.startsWith('database=')) throw invalidRef();
  const params = new URLSearchParams(address.slice('database='.length));
  assertOnlyDatabaseKeys(params);
  const query = (params.get('query') || '').trim();
  if (!query) throw invalidRef('database 地址缺少 query');
  const countryRaw = (params.get('country') || '').trim();
  if (countryRaw && !/^[A-Za-z]{3}$/.test(countryRaw)) {
    throw invalidRef('country 需为 ISO 3166-1 alpha-3');
  }
  return {
    type: 'database',
    query,
    country: countryRaw || undefined,
    limit: parseLimit(params.get('limit')),
  };
}

async function resolveCompany(parsed, ctx, signal) {
  const data = await callUpstream('get-entity-profile', { entity: parsed.entity }, ctx, signal);
  return { type: 'company', data };
}

async function resolveEmission(parsed, ctx, signal) {
  const data = await callUpstream(
    'get-emission-figures',
    { entity: parsed.entity, year: parsed.year },
    ctx,
    signal,
  );
  return {
    type: 'emission',
    data,
    links: {
      company: {
        ref: `${REF_PREFIX}company=${encodeURIComponent(parsed.entity)}`,
        text: parsed.entity,
      },
    },
  };
}

async function resolveDatabase(parsed, ctx, signal) {
  const args = { query: parsed.query };
  if (parsed.country) args.country = parsed.country;
  if (parsed.limit !== undefined) args.limit = parsed.limit;

  const payload = await callUpstream('search-entities', args, ctx, signal);
  const items = rowsOf(payload).map(companyResult);
  const data = { query: parsed.query, items };
  if (parsed.country) data.country = parsed.country;
  return { type: 'database', data };
}

export async function resolve(address, { signal }, ctx) {
  const text = typeof address === 'string' ? address : '';
  if (text.startsWith('company=')) {
    return resolveCompany(parseCompany(text), ctx, signal);
  }
  if (text.startsWith('emission=')) {
    return resolveEmission(parseEmission(text), ctx, signal);
  }
  if (text.startsWith('database=')) {
    return resolveDatabase(parseDatabase(text), ctx, signal);
  }
  throw invalidRef();
}

function searchFailure(startedAt, error) {
  const message = error instanceof Error && error.message ? error.message : '搜索失败';
  return {
    ok: false,
    latencyMs: Date.now() - startedAt,
    error: { kind: 'api', message },
  };
}

async function searchCompanies(query, options = {}, ctx) {
  const startedAt = Date.now();
  try {
    const keyword = String(query ?? '').trim();
    if (!keyword) throw new Error('搜索关键词不能为空');
    const limit = clampLimit(options.recallLimit, 10);
    const payload = await callUpstream(
      'search-entities',
      { query: keyword, limit },
      ctx,
      options.signal,
    );
    const results = rowsOf(payload).map(companyResult);
    return { ok: true, latencyMs: Date.now() - startedAt, results };
  } catch (error) {
    return searchFailure(startedAt, error);
  }
}

export const engine = {
  id: SEARCH_ENGINE_ID,
  group: 'gateway.search',
  name: 'mycelium_companies',
  displayName: 'Mycelium 公司搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Microsoft', 'Tesla', 'Unilever'],
    },
  ],
  runtime: {
    kind: 'search',
    search: searchCompanies,
  },
};
