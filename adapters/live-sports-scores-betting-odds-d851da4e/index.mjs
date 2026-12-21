const LIVE_TOOL = 'get_live_scores';
const DATE_TOOL = 'get_scores_by_date';
const LIST_TOOL = 'list_sports';

const SCOREBOARD_ADDRESS = /^scoreboard=(live|date:(\d{4}-\d{2}-\d{2}))(?::([a-z0-9][a-z0-9_-]{0,39}))?$/i;
const SPORT_ADDRESS = /^sport=([a-z0-9][a-z0-9_-]{0,39})$/i;

const ROW_KEYS = [
  'events', 'items', 'scores', 'games', 'results', 'rows',
  'matches', 'fixtures', 'data', 'live', 'schedule', 'list',
  'result', 'response', 'payload'
];
const SPORT_KEYS = [
  'sports', 'supported_sports', 'common_sports', 'filters',
  'items', 'data', 'results', 'list', 'result', 'response'
];
const ALIAS_KEYS = ['aliases', 'common_aliases', 'alias_map', 'aliases_map'];

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

const isRecord = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function toolText(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  return blocks
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
    .trim();
}

function decodePayload(result) {
  if (result != null && result.structuredContent != null) {
    return result.structuredContent;
  }
  const text = toolText(result);
  if (!text) throw fail('UPSTREAM_ERROR', '上游未返回可解析的数据');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('UPSTREAM_ERROR', '上游返回了无法解析的文本');
  }
}

async function callTool(ctx, name, args) {
  let result;
  try {
    result = await ctx.mcp.call(name, args);
  } catch (error) {
    throw fail('UPSTREAM_UNAVAILABLE', `调用上游工具 ${name} 失败：${error?.message || String(error)}`);
  }
  if (result?.isError) {
    const detail = toolText(result) || '未提供错误详情';
    throw fail('UPSTREAM_ERROR', `上游工具 ${name} 返回错误：${detail}`);
  }
  return decodePayload(result);
}

function findDirectArray(value) {
  for (const field of Object.values(value)) {
    if (Array.isArray(field)) return field;
  }
  return null;
}

function findArray(value, keys, depth = 0) {
  if (Array.isArray(value)) return value;
  if (!isRecord(value) || depth > 2) return null;
  for (const key of keys) {
    const found = findArray(value[key], keys, depth + 1);
    if (found) return found;
  }
  return findDirectArray(value);
}

function isExplicitlyEmpty(payload) {
  if (!isRecord(payload)) return false;
  return payload.count === 0 || payload.total === 0;
}

function rowsFrom(payload) {
  const rows = findArray(payload, ROW_KEYS, 0);
  if (rows === null) {
    if (isExplicitlyEmpty(payload)) return [];
    throw fail('UPSTREAM_ERROR', '无法识别上游返回的赛事列表');
  }
  if (!rows.every(isRecord)) {
    throw fail('UPSTREAM_ERROR', '上游赛事列表包含非对象记录');
  }
  return rows;
}

function normalizeToken(value) {
  return String(value)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '');
}

function tokensOf(value, out = [], depth = 0) {
  if (typeof value === 'string') {
    out.push(value);
    return out;
  }
  if (depth > 4) return out;
  if (Array.isArray(value)) {
    for (const item of value) tokensOf(item, out, depth + 1);
    return out;
  }
  if (isRecord(value)) {
    for (const item of Object.values(value)) tokensOf(item, out, depth + 1);
  }
  return out;
}

function mapEntries(map, alias = false) {
  if (!isRecord(map)) return [];
  return Object.entries(map).map(([id, detail]) => {
    if (alias) return { alias: id, target: detail };
    return isRecord(detail) ? { ...detail, id } : { id, detail };
  });
}

function knownMapEntries(payload) {
  const out = [];
  for (const key of SPORT_KEYS) out.push(...mapEntries(payload[key]));
  for (const key of ALIAS_KEYS) out.push(...mapEntries(payload[key], true));
  return out;
}

function extraMapEntries(payload) {
  const out = [];
  for (const [id, detail] of Object.entries(payload)) {
    if (SPORT_KEYS.includes(id) || ALIAS_KEYS.includes(id)) continue;
    out.push(isRecord(detail) ? { ...detail, id } : { id, detail });
  }
  return out;
}

function sportCandidates(payload) {
  const found = findArray(payload, SPORT_KEYS, 0);
  const out = Array.isArray(found) ? found.slice() : [];
  if (!isRecord(payload)) return out;
  out.push(...knownMapEntries(payload), ...extraMapEntries(payload));
  return out;
}

function findSport(payload, sport) {
  const wanted = normalizeToken(sport);
  for (const entry of sportCandidates(payload)) {
    const hit = tokensOf(entry).some((token) => normalizeToken(token) === wanted);
    if (hit) return { sport, matched: entry };
  }
  return null;
}

async function assertKnownSport(ctx, sport) {
  const payload = await callTool(ctx, LIST_TOOL, {});
  if (!findSport(payload, sport)) {
    throw fail('OBJECT_NOT_FOUND', `未找到运动项目或别名：${sport}`);
  }
}

function isIsoDate(value) {
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day;
}

function parseScoreboard(address) {
  const match = SCOREBOARD_ADDRESS.exec(address);
  if (!match) {
    throw fail('OBJECT_INVALID_REF', 'scoreboard 地址格式应为 scoreboard=live[:项目] 或 scoreboard=date:YYYY-MM-DD[:项目]');
  }
  const scope = match[1].toLowerCase();
  const sport = match[3] ? match[3].toLowerCase() : null;
  if (scope === 'live') return { mode: 'live', date: null, sport };
  if (!isIsoDate(match[2])) {
    throw fail('OBJECT_INVALID_REF', 'scoreboard 日期不是有效的日历日期');
  }
  return { mode: 'date', date: match[2], sport };
}

function scoreArgs(spec) {
  const args = {};
  if (spec.sport) args.sport = spec.sport;
  if (spec.mode === 'date') args.date = spec.date;
  return args;
}

async function loadScores(ctx, spec) {
  const tool = spec.mode === 'live' ? LIVE_TOOL : DATE_TOOL;
  return callTool(ctx, tool, scoreArgs(spec));
}

async function resolveScoreboard(address, ctx) {
  const spec = parseScoreboard(address);
  if (spec.sport) await assertKnownSport(ctx, spec.sport);
  const rows = rowsFrom(await loadScores(ctx, spec));
  return {
    type: 'scoreboard',
    data: {
      scope: spec.mode,
      date: spec.date,
      sport: spec.sport,
      count: rows.length,
      events: rows
    }
  };
}

async function resolveSport(address, ctx) {
  const match = SPORT_ADDRESS.exec(address);
  if (!match) {
    throw fail('OBJECT_INVALID_REF', 'sport 地址格式应为 sport=<项目或别名>');
  }
  const sport = match[1].toLowerCase();
  const payload = await callTool(ctx, LIST_TOOL, {});
  const found = findSport(payload, sport);
  if (!found) throw fail('OBJECT_NOT_FOUND', `未找到运动项目或别名：${sport}`);
  return { type: 'sport', data: found };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string' || address.length === 0) {
    throw fail('OBJECT_INVALID_REF', '地址必须是非空字符串');
  }
  if (address.startsWith('scoreboard=')) return resolveScoreboard(address, ctx);
  if (address.startsWith('sport=')) return resolveSport(address, ctx);
  throw fail('OBJECT_INVALID_REF', '未知地址，仅支持 scoreboard 与 sport');
}
