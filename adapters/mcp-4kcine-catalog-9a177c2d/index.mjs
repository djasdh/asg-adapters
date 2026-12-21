const ADAPTER_ID = 'mcp-4kcine-catalog-9a177c2d';
const SOURCE_SEARCH = 'cine_search_titles';
const SOURCE_GET = 'cine_get_title';
const CANDIDATE_KEYS = ['results', 'titles', 'items', 'candidates'];

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function oneLine(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

function resultText(result) {
  const content = result && result.content;
  if (!Array.isArray(content)) return '';
  const part = content.find((item) => item && item.type === 'text' && typeof item.text === 'string');
  return part ? part.text : '';
}

function parsePayload(result) {
  if (result && result.isError) {
    const message = oneLine(resultText(result)) || '4Kcine 上游读取失败';
    const authPattern = /401|403|unauthor|oauth|api.?key|bearer|auth/i;
    const code = authPattern.test(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UNAVAILABLE';
    throw fail(message, code);
  }
  const structured = result && result.structuredContent;
  if (structured && typeof structured === 'object') return structured;
  const text = resultText(result);
  if (!text) throw fail('4Kcine 上游返回空响应', 'OBJECT_UNAVAILABLE');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('4Kcine 上游返回了无法解析的内容', 'OBJECT_UNAVAILABLE');
  }
}

function positiveId(value) {
  const numeric = typeof value === 'string' ? Number(value.trim()) : value;
  return Number.isSafeInteger(numeric) && numeric > 0 ? numeric : null;
}

function candidateId(item) {
  if (!item || typeof item !== 'object') return null;
  return positiveId(item.movieId ?? item.movie_id);
}

function candidateList(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return null;
  for (const key of CANDIDATE_KEYS) {
    if (Array.isArray(data[key])) return data[key];
  }
  return null;
}

function textField(item, keys) {
  for (const key of keys) {
    const value = item[key];
    if (typeof value === 'string' && value.trim()) return oneLine(value);
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return '';
}

function candidateText(item, id) {
  const fields = [
    textField(item, ['title', 'name', 'originalTitle', 'original_title']),
    textField(item, ['year', 'releaseYear', 'release_year', 'firstAirYear']),
    textField(item, ['mediaType', 'type'])
  ].filter(Boolean);
  return `${fields.length ? fields.join(' · ') : '未命名片目'} · movieId=${id}`;
}

async function searchUpstream(query, options, ctx) {
  const requested = Number(options && options.recallLimit);
  const limit = Math.min(10, Math.max(1, Number.isFinite(requested) ? requested : 5));
  const payload = await ctx.mcp.call(SOURCE_SEARCH, { query, limit });
  const data = parsePayload(payload);
  const list = candidateList(data);
  if (!list) throw fail('4Kcine 搜索响应缺少候选列表', 'OBJECT_UNAVAILABLE');
  const seen = new Set();
  const results = [];
  for (const item of list) {
    const id = candidateId(item);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    results.push({
      ref: `${ADAPTER_ID}@release=${id}`,
      text: oneLine(candidateText(item, id))
    });
    if (results.length >= limit) break;
  }
  return results;
}

function errorText(error) {
  if (error && typeof error.message === 'string' && error.message) return oneLine(error.message);
  return '4Kcine 上游搜索失败';
}

async function search(query, options, ctx) {
  const started = Date.now();
  const text = typeof query === 'string' ? query.trim() : '';
  if (!text) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: '查询不能为空' }
    };
  }
  try {
    const results = await searchUpstream(text, options, ctx);
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: errorText(error) }
    };
  }
}

export async function resolve(address, options, ctx) {
  const match = /^release=(\d+)$/.exec(address);
  if (!match) throw fail('未知的发行档案地址', 'OBJECT_INVALID_REF');
  const movieId = Number(match[1]);
  if (!Number.isSafeInteger(movieId) || movieId <= 0) {
    throw fail('无效的片目编号', 'OBJECT_INVALID_REF');
  }
  const payload = await ctx.mcp.call(SOURCE_GET, { movieId, pageSize: 20 });
  const data = parsePayload(payload);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw fail('4Kcine 返回的发行档案格式无效', 'OBJECT_UNAVAILABLE');
  }
  return { type: 'release', data };
}

export const engine = {
  id: 'gateway.search:mcp-4kcine-catalog-9a177c2d',
  group: 'gateway.search',
  name: '4kcine',
  displayName: '4Kcine 片目与发行规格',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Fight Club', 'Inception', '流浪地球']
    }
  ],
  runtime: {
    kind: 'search',
    search
  }
};
