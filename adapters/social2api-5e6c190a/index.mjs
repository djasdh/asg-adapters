const ADAPTER_ID = 'social2api-5e6c190a';
const OBJECT_TYPE = 'channel';
const LIVE_TOOL = 'social_live';
const LIVE_TASK = 'channels';
const MAX_LIMIT = 20;
const DEFAULT_LIMIT = 5;
const MAX_QUERY_LENGTH = 200;
const SUMMARY_LIMIT = 500;

function adapterError(message, code) {
  return Object.assign(new Error(message), code ? { code } : {});
}

function invalidRef(message = '频道地址无效') {
  return adapterError(message, 'OBJECT_INVALID_REF');
}

function parseBoundedInt(raw, min, max, fallback) {
  if (raw === null || raw === '') return fallback;
  if (!/^\d+$/.test(raw)) throw invalidRef();
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) throw invalidRef();
  return value;
}

function parseAddress(address) {
  const prefix = `${OBJECT_TYPE}=`;
  if (typeof address !== 'string' || !address.startsWith(prefix)) {
    throw invalidRef('未知频道地址');
  }
  const params = new URLSearchParams(address.slice(prefix.length));
  const query = (params.get('query') ?? '').trim();
  if (!query || query.length > MAX_QUERY_LENGTH) {
    throw invalidRef('频道查询词无效');
  }
  const limit = parseBoundedInt(params.get('limit'), 1, MAX_LIMIT, DEFAULT_LIMIT);
  const index = parseBoundedInt(params.get('index'), 0, MAX_LIMIT - 1, 0);
  if (index >= limit) throw invalidRef('频道结果位置超出分页范围');
  return { query, limit, index };
}

function buildRef(query, limit, index) {
  const params = new URLSearchParams({
    query,
    limit: String(limit),
    index: String(index),
  });
  return `${ADAPTER_ID}@${OBJECT_TYPE}=${params.toString()}`;
}

function parsePayload(result) {
  if (result?.structuredContent !== undefined && result?.structuredContent !== null) {
    return result.structuredContent;
  }
  const parts = Array.isArray(result?.content) ? result.content : [];
  const text = parts
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
  if (!text) throw adapterError('上游响应为空', 'OBJECT_INVALID_RESPONSE');
  try {
    return JSON.parse(text);
  } catch {
    throw adapterError('上游响应不是有效 JSON', 'OBJECT_INVALID_RESPONSE');
  }
}

function upstreamText(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  return parts
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join(' ')
    .trim();
}

function isAuthFailure(text) {
  return /api[_ ]?key|unauthor|forbidden|credential|token|401|403|max_attempts|confirm_live|budget/i.test(text);
}

function upstreamError(result) {
  const text = upstreamText(result) || '上游频道读取失败';
  const code = isAuthFailure(text) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR';
  return adapterError(text.slice(0, 500), code);
}

function normalizeError(error, fallback) {
  const message = error instanceof Error && error.message ? error.message : fallback;
  if (typeof error?.code === 'string' && error.code.startsWith('OBJECT_')) {
    return adapterError(message, error.code);
  }
  const code = isAuthFailure(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR';
  return adapterError(message || fallback, code);
}

async function fetchRows(query, limit, ctx) {
  const result = await ctx.mcp.call(LIVE_TOOL, {
    task: LIVE_TASK,
    params: { query, limit },
    max_requests: 1,
    confirm_live: true,
  });
  if (result?.isError) throw upstreamError(result);
  const payload = parsePayload(result);
  if (!Array.isArray(payload?.rows)) {
    throw adapterError('上游响应缺少 rows 数组', 'OBJECT_INVALID_RESPONSE');
  }
  return payload.rows;
}

function assertRow(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) {
    throw adapterError('上游频道记录不是对象', 'OBJECT_INVALID_RESPONSE');
  }
  return row;
}

function recallLimit(options) {
  const value = Number(options?.recallLimit);
  if (!Number.isFinite(value) || value < 1) return DEFAULT_LIMIT;
  return Math.min(Math.floor(value), MAX_LIMIT);
}

function summarizeRow(row) {
  const text = JSON.stringify(row).replace(/[\r\n]+/g, ' ');
  return text.length > SUMMARY_LIMIT ? `${text.slice(0, SUMMARY_LIMIT - 1)}…` : text;
}

export async function resolve(address, options, ctx) {
  try {
    if (options?.signal?.aborted) throw adapterError('频道读取已取消');
    const target = parseAddress(address);
    const rows = await fetchRows(target.query, target.limit, ctx);
    if (target.index >= rows.length) {
      throw adapterError('指定频道候选不存在', 'OBJECT_NOT_FOUND');
    }
    return { type: OBJECT_TYPE, data: assertRow(rows[target.index]) };
  } catch (error) {
    throw normalizeError(error, '读取频道失败');
  }
}

export const engine = {
  id: 'gateway.search:social2api-5e6c190a',
  group: 'gateway.search',
  name: 'social2api-5e6c190a',
  displayName: 'Social2API 视频号',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['城市骑行'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const normalizedQuery = typeof query === 'string' ? query.trim() : '';
        if (!normalizedQuery || normalizedQuery.length > MAX_QUERY_LENGTH) {
          throw adapterError('查询词不能为空且不超过 200 字符');
        }
        const limit = recallLimit(options);
        const rows = await fetchRows(normalizedQuery, limit, ctx);
        const results = rows.slice(0, limit).map((row, index) => ({
          ref: buildRef(normalizedQuery, limit, index),
          text: summarizeRow(assertRow(row)),
        }));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        const normalized = normalizeError(error, '搜索频道失败');
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: normalized.message },
        };
      }
    },
  },
};
