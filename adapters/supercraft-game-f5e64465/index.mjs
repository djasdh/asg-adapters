const ADAPTER = 'supercraft-game-f5e64465';
const TOOL = 'supercraft_game_list_games';
const LIST_KEYS = ['games', 'items', 'results', 'data'];
const ID_KEYS = ['id', 'slug', 'key', 'game', 'gameId', 'game_id'];
const NAME_KEYS = ['name', 'title', 'displayName', 'display_name'];
const DESC_KEYS = ['description', 'summary', 'tagline'];

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function slugify(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function firstString(obj, keys) {
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function rawName(item) {
  if (typeof item === 'string') return item.trim();
  if (!item || typeof item !== 'object') return '';
  return firstString(item, NAME_KEYS);
}

function rawId(item) {
  if (!item || typeof item !== 'object') return '';
  return firstString(item, ID_KEYS);
}

function toRecord(item) {
  const name = rawName(item);
  const id = slugify(rawId(item) || name);
  if (!id) return null;
  const record = { id, name: name || id };
  const description = item && typeof item === 'object'
    ? firstString(item, DESC_KEYS)
    : '';
  if (description) record.description = description;
  return record;
}

function gameData(record, item) {
  const data = { id: record.id, name: record.name };
  if (record.description) data.description = record.description;
  if (item && typeof item === 'object') data.source = item;
  return data;
}

function payloadFrom(result) {
  if (result?.isError) {
    fail('UPSTREAM_ERROR', '上游 list_games 返回错误');
  }
  if (result?.structuredContent != null) return result.structuredContent;
  const content = Array.isArray(result?.content) ? result.content : [];
  for (const part of content) {
    if (part?.type === 'text' && typeof part.text === 'string') {
      try {
        return JSON.parse(part.text);
      } catch {
        fail('UPSTREAM_ERROR', '上游 list_games 响应不是 JSON');
      }
    }
  }
  fail('UPSTREAM_ERROR', '上游 list_games 未返回可解析内容');
}

function findArray(value, depth = 0) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object' || depth >= 2) return null;
  for (const key of LIST_KEYS) {
    if (value[key] === undefined) continue;
    const found = findArray(value[key], depth + 1);
    if (found) return found;
  }
  return null;
}

async function listGames(ctx) {
  let result;
  try {
    result = await ctx.mcp.call(TOOL, {});
  } catch (error) {
    fail('UPSTREAM_ERROR', `list_games 调用失败：${error?.message || '未知错误'}`);
  }
  const games = findArray(payloadFrom(result));
  if (!games) fail('UPSTREAM_ERROR', '无法识别 list_games 的游戏列表结构');
  return games;
}

export async function resolve(address, { signal, version }, ctx) {
  const match = /^game=([^@]+)$/.exec(address);
  if (!match) fail('OBJECT_INVALID_REF', '未知地址，应为 game=<游戏标识>');
  const wanted = slugify(match[1]);
  if (!wanted) fail('OBJECT_INVALID_REF', '游戏标识无效');
  const games = await listGames(ctx);
  for (const item of games) {
    const record = toRecord(item);
    if (record?.id === wanted) {
      return { type: 'game', data: gameData(record, item) };
    }
  }
  fail('OBJECT_NOT_FOUND', `未找到游戏：${wanted}`);
}

function queryTokens(query) {
  return slugify(query).split('-').filter(Boolean);
}

function matches(record, tokens) {
  const haystack = slugify(`${record.name} ${record.id} ${record.description ?? ''}`);
  return tokens.every((token) => haystack.includes(token));
}

function oneLine(value, max = 600) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

export const engine = {
  id: 'gateway.search:supercraft-game-f5e64465',
  group: 'gateway.search',
  name: 'supercraft-game-f5e64465',
  displayName: 'Supercraft 游戏',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['Palworld', 'Project Zomboid', 'zomboid']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const tokens = queryTokens(query);
        if (!tokens.length) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'api', message: '查询不能为空' }
          };
        }
        const limit = Math.max(1, Math.min(Number(options?.recallLimit) || 10, 20));
        const games = await listGames(ctx);
        const results = [];
        for (const item of games) {
          const record = toRecord(item);
          if (!record || !matches(record, tokens)) continue;
          const text = oneLine(record.description
            ? `${record.name}：${record.description}`
            : record.name);
          results.push({ ref: `${ADAPTER}@game=${record.id}`, text });
          if (results.length >= limit) break;
        }
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || '搜索失败' }
        };
      }
    }
  }
};
