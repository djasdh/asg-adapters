const ADAPTER = 'tmdb-6dd07c34';
const GET_MOVIE = 'tmdb_6dd07c34_get_movie';
const SEARCH_MOVIES = 'tmdb_6dd07c34_search_movies';
const LIST_KEYS = ['results', 'movies', 'items', 'data'];
const AUTH_RE = /TMDB_API_TOKEN|unauthori[sz]ed|invalid.{0,20}token|\b401\b/i;
const NOT_FOUND_RE = /not found|no such|does not exist|\b404\b/i;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function textOf(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .map((block) => (typeof block?.text === 'string' ? block.text : ''))
    .join(' ')
    .trim();
}

function parseText(text) {
  if (!text) throw fail('OBJECT_INVALID_RESPONSE', '上游未返回数据');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('OBJECT_INVALID_RESPONSE', '上游返回了无法解析的数据');
  }
}

function mapUpstreamError(text) {
  const detail = text.slice(0, 240);
  if (AUTH_RE.test(text)) {
    return fail('OBJECT_AUTH_REQUIRED', `TMDB 凭据缺失或无效：${detail}`);
  }
  if (NOT_FOUND_RE.test(text)) {
    return fail('OBJECT_NOT_FOUND', `上游未找到对象：${detail}`);
  }
  return fail('OBJECT_UPSTREAM_ERROR', `上游调用失败：${detail || '未知错误'}`);
}

function payloadOf(result) {
  if (result?.isError) throw mapUpstreamError(textOf(result));
  const structured = result?.structuredContent;
  if (structured !== undefined && structured !== null) return structured;
  return parseText(textOf(result));
}

function movieIdFrom(address) {
  const match = /^movie=(\d+)$/.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '地址应形如 movie=<TMDB 电影数字 ID>');
  const id = Number(match[1]);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw fail('OBJECT_INVALID_REF', '无效的 TMDB 电影 ID');
  }
  return id;
}

export async function resolve(address, _meta, ctx) {
  const id = movieIdFrom(address);
  const result = await ctx.mcp.call(GET_MOVIE, { id });
  const data = payloadOf(result);
  if (!isPlainObject(data)) {
    throw fail('OBJECT_INVALID_RESPONSE', '上游返回的电影数据格式不正确');
  }
  return { type: 'movie', data };
}

function rowsOf(payload) {
  if (Array.isArray(payload)) return payload;
  if (!isPlainObject(payload)) return [];
  for (const key of LIST_KEYS) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  return [];
}

function pickText(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function describeMovie(raw, id) {
  const title = pickText(raw.title, raw.name, raw.original_title) || `TMDB 电影 ${id}`;
  const date = pickText(raw.release_date, raw.first_air_date);
  const overview = pickText(raw.overview).replace(/\s+/g, ' ');
  const parts = [title];
  if (date) parts.push(`(${date.slice(0, 4)})`);
  if (overview) parts.push(`— ${overview.slice(0, 240)}`);
  return parts.join(' ').replace(/\s+/g, ' ');
}

function toCandidate(raw) {
  if (!isPlainObject(raw)) return null;
  const id = Number(raw.id);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  return { ref: `${ADAPTER}@movie=${id}`, text: describeMovie(raw, id) };
}

function candidatesOf(payload) {
  const out = [];
  for (const row of rowsOf(payload)) {
    const item = toCandidate(row);
    if (item) out.push(item);
  }
  return out;
}

function limitOf(options) {
  const n = options?.recallLimit;
  if (Number.isInteger(n) && n > 0) return Math.min(n, 20);
  return 10;
}

export const engine = {
  id: 'gateway.search:tmdb-6dd07c34',
  group: 'gateway.search',
  name: 'tmdb',
  displayName: 'TMDB 电影搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Dune', 'Oppenheimer', '千与千寻'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const keyword = String(query ?? '').trim();
      if (!keyword) {
        return {
          ok: false,
          latencyMs: 0,
          error: { kind: 'invalid', message: '搜索关键词不能为空' },
        };
      }
      try {
        const result = await ctx.mcp.call(SEARCH_MOVIES, { query: keyword });
        const results = candidatesOf(payloadOf(result)).slice(0, limitOf(options));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (err) {
        const message = String(err?.message ?? err);
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message },
        };
      }
    },
  },
};
