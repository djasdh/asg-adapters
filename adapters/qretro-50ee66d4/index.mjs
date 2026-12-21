const ADAPTER_ID = 'qretro-50ee66d4';

const TOOLS = {
  game: 'qretro_poker_game_get',
  product: 'qretro_retro_board_summary_get',
  search: 'qretro_retro_boards_search',
};

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._~-]*$/;
const ROW_KEYS = ['boards', 'items', 'results', 'data', 'hits'];

function fail(message, code) {
  const err = new Error(message);
  if (code) err.code = code;
  return err;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isAuthMessage(message) {
  return /unauthori[sz]ed|forbidden|insufficient[_\s-]?scope|oauth|invalid[_\s-]?token|401|403/i.test(message);
}

function textContent(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('')
    .trim();
}

function errorText(result) {
  return textContent(result).replace(/\s+/g, ' ').trim();
}

function parseContent(result) {
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = textContent(result);
  if (!text) throw fail('上游返回为空', 'UPSTREAM_EMPTY');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游返回不是合法 JSON', 'UPSTREAM_BAD_JSON');
  }
}

async function invoke(tool, args, ctx, signal, label) {
  try {
    return await ctx.mcp.call(tool, args, { signal });
  } catch (cause) {
    const message = cause?.message || String(cause);
    const code = isAuthMessage(message) ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR';
    throw fail(`${label}失败：${message}`, code);
  }
}

function upstreamFailure(result, label) {
  const detail = errorText(result) || '上游返回错误';
  const code = isAuthMessage(detail) ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR';
  return fail(`${label}失败：${detail}`, code);
}

async function call(tool, args, ctx, signal, label) {
  const result = await invoke(tool, args, ctx, signal, label);
  if (!result || result.isError) throw upstreamFailure(result, label);
  return parseContent(result);
}

function firstPresent(source, keys) {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === 'string' || typeof value === 'number') return String(value);
  }
  return null;
}

function toEntity(data, wrapperKeys, idKeys, fallbackId) {
  if (!isObject(data)) return null;
  let entity = data;
  for (const key of wrapperKeys) {
    if (isObject(data[key])) {
      entity = data[key];
      break;
    }
  }
  const copy = { ...entity };
  if (copy.id === undefined || copy.id === null) {
    copy.id = firstPresent(entity, idKeys) ?? fallbackId;
  }
  return copy;
}

function parseAddress(address) {
  const match = /^(game|product)=([^=\s]+)$/.exec(String(address ?? ''));
  if (!match || !ID_RE.test(match[2])) throw fail('未知或无效的对象地址', 'OBJECT_INVALID_REF');
  return { type: match[1], id: match[2] };
}

export async function resolve(address, options, ctx) {
  const { type, id } = parseAddress(address);
  const signal = options?.signal;

  if (type === 'game') {
    const data = await call(TOOLS.game, { game_id: id }, ctx, signal, '读取牌局');
    const entity = toEntity(data, ['game', 'item', 'result', 'data'], ['id', 'game_id', 'uuid'], id);
    if (!entity) throw fail('上游未返回牌局对象', 'OBJECT_NOT_FOUND');
    return { type: 'game', data: entity };
  }

  const data = await call(TOOLS.product, { board_id: id }, ctx, signal, '读取回顾板');
  const entity = toEntity(data, ['board', 'summary', 'item', 'result', 'data'], ['id', 'board_id', 'uuid'], id);
  if (!entity) throw fail('上游未返回回顾板对象', 'OBJECT_NOT_FOUND');
  return { type: 'product', data: entity };
}

function rowsOf(data) {
  if (Array.isArray(data)) return data;
  if (!isObject(data)) return [];
  for (const key of ROW_KEYS) {
    if (Array.isArray(data[key])) return data[key];
  }
  return [];
}

function rowId(row) {
  if (!isObject(row)) return null;
  const value = row.board_id ?? row.boardId ?? row.id ?? row.uuid;
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  return String(value);
}

function isValidId(value) {
  return typeof value === 'string' && ID_RE.test(value);
}

function compact(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).replace(/\s+/g, ' ').trim();
}

function rowText(row, id) {
  if (!isObject(row)) return `回顾板 ${id}`;
  const candidates = [row.title, row.name, row.summary, row.team_name, row.teamName, row.date, row.created_at];
  const unique = [...new Set(candidates.map(compact).filter(Boolean))];
  return (unique.length ? unique.join(' · ') : `回顾板 ${id}`).slice(0, 1000);
}

function addResult(row, seen, out, limit) {
  if (out.length >= limit) return;
  const id = rowId(row);
  if (!isValidId(id) || seen.has(id)) return;
  seen.add(id);
  out.push({ ref: `${ADAPTER_ID}@product=${id}`, text: rowText(row, id) });
}

function collectResults(data, limit) {
  const seen = new Set();
  const out = [];
  for (const row of rowsOf(data)) {
    addResult(row, seen, out, limit);
    if (out.length >= limit) break;
  }
  return out;
}

function limitOf(options) {
  const value = Number(options?.recallLimit);
  return Number.isFinite(value) && value >= 1 ? Math.floor(value) : 10;
}

function searchFailure(started, message) {
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: { kind: 'api', message },
  };
}

export const engine = {
  id: 'gateway.search:qretro',
  group: 'gateway.search',
  name: 'qretro',
  displayName: 'QRetro 回顾板搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['flaky tests', 'sprint retrospective blockers'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const q = typeof query === 'string' ? query.trim() : '';
      if (!q) return searchFailure(started, '查询不能为空');
      try {
        const data = await call(
          TOOLS.search,
          { query: q },
          ctx,
          options?.signal,
          '搜索回顾板',
        );
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: collectResults(data, limitOf(options)),
        };
      } catch (cause) {
        return searchFailure(started, cause?.message || '搜索失败');
      }
    },
  },
};
