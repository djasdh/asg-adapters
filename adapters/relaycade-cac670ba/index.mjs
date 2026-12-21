const ADAPTER_ID = 'relaycade-cac670ba';
const SORTS = ['week', 'all', 'new'];
const GAME_MARKERS = ['id', 'title', 'name', 'slug'];
const SEARCH_FIELDS = ['title', 'name', 'pitch', 'description', 'genre', 'creator', 'author', 'summary'];
const AUTH_HINT = /auth|token|sign.?in|log.?in|unauthor|credential|401/i;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  throw error;
}

function isObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function contentText(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  return parts
    .filter(part => part && typeof part.text === 'string')
    .map(part => part.text)
    .join('\n')
    .trim();
}

function parseContent(result) {
  if (result?.isError) {
    const message = contentText(result) || '上游工具返回错误';
    fail(message, AUTH_HINT.test(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR');
  }
  if (isObject(result?.structuredContent)) return result.structuredContent;
  const text = contentText(result);
  if (!text) fail('上游未返回数据', 'OBJECT_UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function call(tool, args, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    fail(`调用 ${tool} 失败：${error?.message || error}`, 'OBJECT_UPSTREAM_ERROR');
  }
  return parseContent(result);
}

function listFrom(data, keys) {
  if (Array.isArray(data)) return data;
  if (!isObject(data)) return [];
  for (const key of keys) {
    const value = data[key];
    if (Array.isArray(value)) return value;
    if (isObject(value)) {
      const nested = listFrom(value, keys);
      if (nested.length) return nested;
    }
  }
  return [];
}

function objectFrom(data, keys) {
  if (!isObject(data)) fail('上游返回格式无效', 'OBJECT_UPSTREAM_ERROR');
  for (const key of keys) {
    if (isObject(data[key])) return data[key];
  }
  return data;
}

function makeRef(type, id) {
  return `${ADAPTER_ID}@${type}=${encodeURIComponent(id)}`;
}

function decodeValue(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function gameId(entry) {
  if (!isObject(entry)) return null;
  const core = isObject(entry.game) ? entry.game : entry;
  const raw = core.id ?? core.game_id ?? core.gameId;
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw);
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
}

function titleOf(entry) {
  const core = isObject(entry?.game) ? entry.game : entry;
  if (typeof core?.title === 'string' && core.title.trim()) return core.title.trim();
  if (typeof core?.name === 'string' && core.name.trim()) return core.name.trim();
  return '';
}

function hasGameFields(value) {
  return isObject(value) && GAME_MARKERS.some(key => key in value);
}

async function chartList(sort, ctx) {
  const data = await call('relaycade_get_charts', { sort }, ctx);
  return listFrom(data, ['games', 'items', 'entries', 'chart', 'results', 'data']);
}

function entryAtRank(list, rank) {
  const marked = list.find(entry => Number(entry?.rank) === rank);
  if (marked) return marked;
  return list[rank - 1] || null;
}

async function gameIdFromRank(sort, rank, ctx) {
  const entry = entryAtRank(await chartList(sort, ctx), rank);
  const id = gameId(entry);
  if (!id) fail(`榜单 ${sort} 中找不到第 ${rank} 名`, 'OBJECT_NOT_FOUND');
  return id;
}

function gameArgs(id) {
  return { id: /^\d+$/.test(id) ? Number(id) : id };
}

async function resolveGame(raw, ctx) {
  const value = decodeValue(raw).trim();
  const locator = /^(week|all|new):([1-9]\d*)$/.exec(value);
  const id = locator ? await gameIdFromRank(locator[1], Number(locator[2]), ctx) : value;
  if (!id) fail('未指定游戏', 'OBJECT_NOT_FOUND');
  const data = await call('relaycade_get_game', gameArgs(id), ctx);
  const game = objectFrom(data, ['game', 'item', 'data', 'result']);
  if (!hasGameFields(game)) fail('上游返回的游戏数据无效', 'OBJECT_UPSTREAM_ERROR');
  return { type: 'game', data: game };
}

function chartItem(entry) {
  const id = gameId(entry);
  if (!id) return null;
  const rank = Number.isFinite(Number(entry?.rank)) ? `#${entry.rank} ` : '';
  const text = (rank + titleOf(entry)).trim() || id;
  return { ref: makeRef('game', id), text };
}

async function resolveGroup(raw, ctx) {
  const sort = decodeValue(raw).trim();
  if (!SORTS.includes(sort)) fail(`未知榜单分组：${sort}`, 'OBJECT_NOT_FOUND');
  const entries = await chartList(sort, ctx);
  const items = entries.map(chartItem).filter(Boolean);
  return { type: 'group', data: { sort, items } };
}

async function resolveReview(raw, ctx) {
  const value = decodeValue(raw).trim();
  if (value !== 'all') fail('审核对象仅支持 review=all', 'OBJECT_INVALID_REF');
  const data = await call('relaycade_check_review_status', {}, ctx);
  const list = listFrom(data, ['reviews', 'games', 'items', 'entries', 'statuses', 'data', 'result']);
  const detail = list.length ? { reviews: list } : objectFrom(data, ['review', 'data', 'result']);
  return { type: 'review', data: detail };
}

export async function resolve(address, meta, ctx) {
  const match = /^(game|group|review)=(.+)$/.exec(String(address));
  if (!match) fail('未知地址', 'OBJECT_INVALID_REF');
  if (match[1] === 'game') return resolveGame(match[2], ctx);
  if (match[1] === 'group') return resolveGroup(match[2], ctx);
  return resolveReview(match[2], ctx);
}

function oneLine(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

function tokenize(query) {
  return [...new Set(String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean))];
}

function searchText(entry) {
  const core = isObject(entry?.game) ? entry.game : entry;
  return SEARCH_FIELDS
    .map(key => core?.[key])
    .filter(value => typeof value === 'string' && value.trim())
    .map(value => value.trim())
    .join(' · ');
}

function matches(text, tokens) {
  const lower = text.toLowerCase();
  return tokens.some(token => lower.includes(token));
}

function addMatches(entries, state, limit) {
  for (const entry of entries) {
    const id = gameId(entry);
    if (!id || state.seen.has(id)) continue;
    const text = searchText(entry);
    if (!text) continue;
    if (!matches(text, state.tokens)) continue;
    state.seen.add(id);
    state.results.push({ ref: makeRef('game', id), text: oneLine(text).slice(0, 600) });
    if (state.results.length >= limit) return;
  }
}

async function searchGames(query, options, ctx) {
  const tokens = tokenize(query);
  if (!tokens.length) return [];
  const raw = Number(options?.recallLimit);
  const limit = Number.isInteger(raw) && raw > 0 ? Math.min(raw, 50) : 20;
  const state = { tokens, seen: new Set(), results: [] };
  for (const sort of SORTS) {
    addMatches(await chartList(sort, ctx), state, limit);
    if (state.results.length >= limit) break;
  }
  return state.results;
}

export const engine = {
  id: 'gateway.search:relaycade-cac670ba',
  group: 'gateway.search',
  name: 'relaycade-cac670ba',
  displayName: 'Relaycade 游戏搜索',
  capabilities: () => [
    { category: 'general', requiresQuery: true, examples: ['puzzle', 'platformer', 'arcade'] }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const results = await searchGames(query, options, ctx);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: String(error?.message || error) }
        };
      }
    }
  }
};
