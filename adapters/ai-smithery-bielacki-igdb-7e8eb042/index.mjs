const ADAPTER_ID = 'ai-smithery-bielacki-igdb-7e8eb042';
const SEARCH_SOURCE = 'igdb_search_games';
const GAME_SOURCE = 'igdb_game_details';
const LIST_KEYS = ['result', 'games', 'results', 'data', 'items'];
const WRAP_KEYS = ['result', 'game', 'data'];
const AUTH_RE = /auth|unauthor|credential|token|401|403|forbidden/i;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function resultText(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  return blocks
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text.trim())
    .filter(Boolean)
    .join('\n');
}

function upstreamError(result) {
  const message = resultText(result).slice(0, 500) || '上游工具返回错误';
  if (AUTH_RE.test(message)) {
    return fail(`上游认证失败：${message}`, 'OBJECT_AUTH_REQUIRED');
  }
  return fail(`上游读取失败：${message}`);
}

function parseContentBlocks(content) {
  const blocks = Array.isArray(content) ? content : [];
  const texts = blocks
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text.trim())
    .filter(Boolean);
  if (!texts.length) {
    throw fail('上游返回空响应', 'OBJECT_INVALID_RESPONSE');
  }
  const candidates = [texts.join('\n'), ...texts];
  for (const text of candidates) {
    try {
      return JSON.parse(text);
    } catch {
      // 尝试下一个候选文本块
    }
  }
  throw fail('上游响应不是有效 JSON', 'OBJECT_INVALID_RESPONSE');
}

function hasStructured(result) {
  const value = result?.structuredContent;
  if (value === null || value === undefined) return false;
  if (Array.isArray(value)) return value.length > 0;
  return typeof value === 'object' && Object.keys(value).length > 0;
}

function parsePayload(result) {
  if (result?.isError) throw upstreamError(result);
  if (hasStructured(result)) return result.structuredContent;
  return parseContentBlocks(result?.content);
}

async function callTool(source, args, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (AUTH_RE.test(message)) {
      throw fail(`上游认证失败：${message}`, 'OBJECT_AUTH_REQUIRED');
    }
    throw error;
  }
  return parsePayload(result);
}

function listFromPayload(payload) {
  if (Array.isArray(payload)) return payload;
  if (!isRecord(payload)) return null;
  for (const key of LIST_KEYS) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  if (isRecord(payload.result)) return listFromPayload(payload.result);
  return null;
}

function unwrapRecord(payload) {
  let current = payload;
  for (const key of WRAP_KEYS) {
    if (isRecord(current) && !('id' in current) && isRecord(current[key])) {
      current = current[key];
      break;
    }
  }
  return current;
}

function normalizeGame(raw, expectedId) {
  if (!isRecord(raw)) {
    throw fail('上游游戏数据格式无效', 'OBJECT_INVALID_RESPONSE');
  }
  const hasUpstreamId = raw.id !== undefined && raw.id !== null;
  const id = Number(hasUpstreamId ? raw.id : expectedId);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw fail('上游游戏 ID 无效', 'OBJECT_INVALID_RESPONSE');
  }
  if (expectedId !== undefined && id !== expectedId) {
    throw fail('上游返回了其他游戏', 'OBJECT_INVALID_RESPONSE');
  }
  const data = { ...raw, id };
  if (typeof data.name === 'string') data.name = data.name.trim();
  return data;
}

function sameId(item, expectedId) {
  return isRecord(item) && Number(item.id) === expectedId;
}

function pickFromList(list, expectedId) {
  if (list.length === 0) {
    throw fail('未找到游戏', 'OBJECT_NOT_FOUND');
  }
  const exact = list.find((item) => sameId(item, expectedId));
  if (exact) return normalizeGame(exact, expectedId);
  if (list.length === 1) return normalizeGame(list[0], expectedId);
  throw fail('未找到游戏', 'OBJECT_NOT_FOUND');
}

function pickGame(payload, expectedId) {
  const list = listFromPayload(payload);
  if (list) return pickFromList(list, expectedId);
  return normalizeGame(unwrapRecord(payload), expectedId);
}

function singleLine(text, maxLength) {
  const compact = String(text).replace(/\s+/g, ' ').trim();
  if (compact.length <= maxLength) return compact;
  return `${compact.slice(0, maxLength - 1)}…`;
}

function gameText(game) {
  const parts = [];
  const name = typeof game.name === 'string' ? game.name.trim() : '';
  parts.push(name || `IGDB 游戏 #${game.id}`);
  const rating = Number(game.rating ?? game.aggregated_rating);
  if (Number.isFinite(rating)) parts.push(`评分 ${rating.toFixed(1)}`);
  if (typeof game.summary === 'string' && game.summary.trim()) {
    parts.push(game.summary.trim());
  }
  return singleLine(parts.join(' — '), 400);
}

function toSearchResults(games) {
  const records = games.filter(isRecord);
  const results = records.map((raw) => {
    const game = normalizeGame(raw);
    return { ref: `${ADAPTER_ID}@game=${game.id}`, text: gameText(game) };
  });
  if (games.length > 0 && results.length === 0) {
    throw fail('上游搜索结果格式无效', 'OBJECT_INVALID_RESPONSE');
  }
  return results;
}

function limitFor(recallLimit) {
  const value = Number(recallLimit);
  if (!Number.isFinite(value)) return 10;
  return Math.min(500, Math.max(1, Math.trunc(value)));
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function searchFailure(startedAt, message) {
  return {
    ok: false,
    latencyMs: Date.now() - startedAt,
    error: { kind: 'api', message },
  };
}

export async function resolve(address, _options, ctx) {
  const match = /^game=(\d+)$/.exec(address);
  if (!match) throw fail('未知的 game 地址', 'OBJECT_INVALID_REF');
  const id = Number(match[1]);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw fail('无效的游戏 ID', 'OBJECT_INVALID_REF');
  }
  const payload = await callTool(GAME_SOURCE, { game_id: id }, ctx);
  return { type: 'game', data: pickGame(payload, id) };
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'IGDB 游戏',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Elden Ring', 'Persona 5'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      try {
        const q = typeof query === 'string' ? query.trim() : '';
        if (!q) return searchFailure(startedAt, '查询不能为空');
        const payload = await callTool(
          SEARCH_SOURCE,
          { query: q, limit: limitFor(options?.recallLimit) },
          ctx,
        );
        const games = listFromPayload(payload);
        if (!games) {
          throw fail('上游搜索结果格式无效', 'OBJECT_INVALID_RESPONSE');
        }
        return {
          ok: true,
          latencyMs: Date.now() - startedAt,
          results: toSearchResults(games),
        };
      } catch (error) {
        return searchFailure(startedAt, errorMessage(error));
      }
    },
  },
};
