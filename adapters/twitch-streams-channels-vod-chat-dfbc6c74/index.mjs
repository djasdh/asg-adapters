const ADAPTER_ID = 'twitch-streams-channels-vod-chat-dfbc6c74';
const SOURCE = 'twitch_scraper';
const DEFAULT_STREAM_LIMIT = 20;
const CHAT_MAX_ITEMS = 2000;

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function authCode(message) {
  const text = String(message || '').toLowerCase();
  return /token|unauthor|forbidden|401|403/.test(text) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM';
}

function resultText(result) {
  const content = Array.isArray(result && result.content) ? result.content : [];
  const part = content.find((item) => item && item.type === 'text' && typeof item.text === 'string');
  return part ? part.text : '';
}

function parsePayload(result) {
  if (result && result.structuredContent != null) return result.structuredContent;
  const text = resultText(result);
  if (!text) throw fail('上游返回为空', 'OBJECT_UPSTREAM');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游返回不是合法 JSON', 'OBJECT_UPSTREAM');
  }
}

function normalizeRows(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && Array.isArray(payload.items)) return payload.items;
  if (payload && Array.isArray(payload.rows)) return payload.rows;
  throw fail('上游返回不是行记录数组', 'OBJECT_UPSTREAM');
}

function toolFailure(result) {
  const message = resultText(result) || '上游工具返回错误';
  return fail(message, authCode(message));
}

async function callActor(input, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(SOURCE, input);
  } catch (error) {
    const message = error && error.message ? error.message : '上游调用失败';
    throw fail(message, authCode(message));
  }
  if (result && result.isError) throw toolFailure(result);
  return normalizeRows(parsePayload(result));
}

function assertNoRowError(rows) {
  const bad = rows.find((row) => row && typeof row.error === 'string' && row.error.length > 0);
  if (bad) throw fail(bad.error, authCode(bad.error));
}

function loadStreams(game, limit, ctx) {
  return callActor({ mode: 'streams', games: [game], maxItems: limit }, ctx);
}

function parseGameAddress(address) {
  const match = /^game-streams=(.+)$/.exec(address);
  if (!match) throw fail('未知地址', 'OBJECT_INVALID_REF');
  let game;
  try {
    game = decodeURIComponent(match[1]);
  } catch {
    throw fail('游戏参数编码无效', 'OBJECT_INVALID_REF');
  }
  const normalized = game.trim();
  if (!normalized) throw fail('游戏参数不能为空', 'OBJECT_INVALID_REF');
  return normalized;
}

function parseVodId(address) {
  const match = /^vod-chat=(\d+)$/.exec(address);
  if (!match) throw fail('未知地址', 'OBJECT_INVALID_REF');
  return match[1];
}

async function resolveGameStreams(address, ctx) {
  const game = parseGameAddress(address);
  const rows = await loadStreams(game, DEFAULT_STREAM_LIMIT, ctx);
  assertNoRowError(rows);
  return { type: 'game-streams', data: { game, streams: rows } };
}

async function resolveVodChat(address, ctx) {
  const vodId = parseVodId(address);
  const vodUrl = `https://www.twitch.tv/videos/${vodId}`;
  const rows = await callActor({ mode: 'vod_chat', vodUrls: [vodUrl], maxItems: CHAT_MAX_ITEMS }, ctx);
  assertNoRowError(rows);
  const data = { vodId, vodUrl, rowCount: rows.length, rows };
  return { type: 'vod-chat', data };
}

export async function resolve(address, _meta, ctx) {
  if (typeof address !== 'string') throw fail('未知地址', 'OBJECT_INVALID_REF');
  if (address.startsWith('game-streams=')) return resolveGameStreams(address, ctx);
  if (address.startsWith('vod-chat=')) return resolveVodChat(address, ctx);
  throw fail('未知地址', 'OBJECT_INVALID_REF');
}

function positiveLimit(value, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return fallback;
  return Math.max(1, Math.floor(number));
}

function rowBrief(row) {
  if (row && typeof row === 'object') {
    for (const key of ['title', 'channelName', 'channel', 'name', 'login']) {
      if (typeof row[key] === 'string' && row[key].trim()) return row[key].trim();
    }
  }
  try {
    return JSON.stringify(row);
  } catch {
    return String(row);
  }
}

function summarize(game, rows) {
  const brief = rows.slice(0, 3).map(rowBrief).join(' | ');
  const more = rows.length > 3 ? ` | 等共 ${rows.length} 条` : '';
  return `Twitch 游戏 ${game} 的直播流：${brief}${more}`.replace(/\s+/g, ' ').slice(0, 800);
}

async function search(query, options, ctx) {
  const started = Date.now();
  try {
    const game = typeof query === 'string' ? query.trim() : '';
    if (!game) throw fail('查询不能为空', 'SEARCH_INVALID_QUERY');
    const limit = positiveLimit(options && options.recallLimit, DEFAULT_STREAM_LIMIT);
    const rows = await loadStreams(game, limit, ctx);
    assertNoRowError(rows);
    const results = rows.length === 0 ? [] : [{
      ref: `${ADAPTER_ID}@game-streams=${encodeURIComponent(game)}`,
      text: summarize(game, rows),
    }];
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    const message = error && error.message ? error.message : '搜索失败';
    return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message } };
  }
}

export const engine = {
  id: 'gateway.search:twitch-streams-channels-vod-chat-dfbc6c74',
  group: 'gateway.search',
  name: 'twitch-streams-channels-vod-chat-dfbc6c74',
  displayName: 'Twitch 直播流',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['just-chatting'],
  }],
  runtime: {
    kind: 'search',
    search,
  },
};
