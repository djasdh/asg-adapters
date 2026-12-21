const ADAPTER_ID = 'movie-scene-map-18e33504';
const ENGINE_ID = `gateway.search:${ADAPTER_ID}`;
const MAX_RECALL = 50;
const DEFAULT_RECALL = 10;

const ITEM_KEYS = ['results', 'items', 'productions', 'locations', 'matches', 'records'];
const LABEL_KEYS = {
  production: ['title', 'name', 'label'],
  location: ['name', 'place', 'title', 'label'],
};
const SUMMARY_KEYS = ['year', 'medium', 'kind', 'type', 'country', 'countries', 'relation'];

function invalidRef() {
  const err = new Error('未知地址');
  err.code = 'OBJECT_INVALID_REF';
  return err;
}

function decodePart(raw) {
  try {
    const value = decodeURIComponent(raw).trim();
    return value || null;
  } catch {
    return null;
  }
}

function parseAddress(address) {
  const match = /^(title|place)=(.+)$/.exec(typeof address === 'string' ? address : '');
  if (!match) throw invalidRef();
  const value = decodePart(match[2]);
  if (!value) throw invalidRef();
  return { kind: match[1], value };
}

function errorText(result) {
  if (!Array.isArray(result?.content)) return '';
  const part = result.content.find((item) => item && item.type === 'text' && typeof item.text === 'string');
  return part ? part.text : '';
}

function isNotFound(message) {
  return /not found|no (?:match|result|production|location|place)|nothing|unknown|不存在|未找到/i.test(message);
}

function structuredOf(result) {
  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object' && !Array.isArray(structured)) return structured;
  const text = errorText(result);
  if (!text) return null;
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function toolError(result) {
  const message = errorText(result) || '上游工具返回错误';
  const err = new Error(message);
  if (isNotFound(message)) err.code = 'OBJECT_NOT_FOUND';
  return err;
}

function objectOf(result) {
  if (!result) throw new Error('上游无响应');
  if (result.isError) throw toolError(result);
  const object = structuredOf(result);
  if (!object) throw new Error('上游未返回有效的 JSON 对象');
  return object;
}

async function callObject(tool, args, ctx) {
  const result = await ctx.mcp.call(tool, args);
  return objectOf(result);
}

export async function resolve(address, _options, ctx) {
  const { kind, value } = parseAddress(address);
  if (kind === 'title') {
    const data = await callObject('where_was_it_filmed', { title: value }, ctx);
    return { type: 'production', data };
  }
  const data = await callObject('what_was_filmed_here', { place: value }, ctx);
  return { type: 'location', data };
}

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function itemArray(payload) {
  if (Array.isArray(payload)) return payload.filter(isObject);
  for (const key of ITEM_KEYS) {
    if (Array.isArray(payload?.[key])) return payload[key].filter(isObject);
  }
  for (const value of Object.values(payload ?? {})) {
    if (Array.isArray(value) && value.some(isObject)) return value.filter(isObject);
  }
  return [];
}

function labelOf(item, kind) {
  for (const key of LABEL_KEYS[kind]) {
    const value = item[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  const nestedKey = kind === 'production' ? 'production' : 'location';
  const nested = item[nestedKey];
  if (isObject(nested)) return labelOf(nested, kind);
  return '';
}

function summaryOf(item, label, kind) {
  const parts = [kind === 'production' ? '作品' : '地点', label];
  for (const key of SUMMARY_KEYS) {
    const value = item[key];
    if (typeof value === 'string' || typeof value === 'number') parts.push(String(value));
  }
  return parts.join(' · ').replace(/\s+/g, ' ').slice(0, 300);
}

function resultsFrom(payload, kind) {
  const prefix = kind === 'production' ? 'production@title=' : 'location@place=';
  const results = [];
  for (const item of itemArray(payload)) {
    const label = labelOf(item, kind);
    if (!label) continue;
    results.push({ ref: prefix + encodeURIComponent(label), text: summaryOf(item, label, kind) });
  }
  return results;
}

function dedupe(results) {
  const seen = new Set();
  const unique = [];
  for (const result of results) {
    if (seen.has(result.ref)) continue;
    seen.add(result.ref);
    unique.push(result);
  }
  return unique;
}

function recallLimit(options) {
  const requested = Number(options?.recallLimit);
  if (!Number.isFinite(requested) || requested <= 0) return DEFAULT_RECALL;
  return Math.min(Math.floor(requested), MAX_RECALL);
}

async function searchBoth(query, ctx) {
  const [productions, locations] = await Promise.allSettled([
    ctx.mcp.call('search_productions', { query }),
    ctx.mcp.call('search_locations', { query }),
  ]);
  const pairs = [[productions, 'production'], [locations, 'location']];
  const state = { results: [], errors: [], succeeded: 0 };
  for (const [settled, kind] of pairs) {
    if (settled.status === 'rejected') {
      state.errors.push(settled.reason?.message || '调用失败');
      continue;
    }
    try {
      state.results.push(...resultsFrom(objectOf(settled.value), kind));
      state.succeeded += 1;
    } catch (err) {
      state.errors.push(err.message);
    }
  }
  return state;
}

export const engine = {
  id: ENGINE_ID,
  group: 'gateway.search',
  name: 'movie_scene_map',
  displayName: 'Movie Scene Map 作品与地点',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Inception', 'Paris', '京都'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const text = typeof query === 'string' ? query.trim() : '';
      if (!text) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'validation', message: '查询不能为空' },
        };
      }
      try {
        const state = await searchBoth(text, ctx);
        if (state.succeeded === 0) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'api', message: state.errors.join('；') || '上游搜索失败' },
          };
        }
        const results = dedupe(state.results).slice(0, recallLimit(options));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: err?.message || '上游搜索失败' },
        };
      }
    },
  },
};
