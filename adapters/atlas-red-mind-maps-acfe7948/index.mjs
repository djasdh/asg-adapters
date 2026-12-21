const ADAPTER_ID = 'atlas-red-mind-maps-acfe7948';
const TOOLS = Object.freeze({
  list: 'atlas_red_mm_acfe7948_list_maps',
  get: 'atlas_red_mm_acfe7948_get_map',
  search: 'atlas_red_mm_acfe7948_search_maps'
});

const ID_KEYS = ['id', 'map_id', 'mapId', 'uuid'];
const AUTH_RE = /unauthori[sz]ed|forbidden|oauth|access.?token|sign.?in|401|403/i;
const ARG_RE = /argument|parameter|required|missing|invalid|unknown|unexpected|schema|参数/i;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function firstString(obj, keys) {
  if (!isObject(obj)) return '';
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 500);
}

function contentText(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  return parts
    .filter(part => part && typeof part.text === 'string')
    .map(part => part.text)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 600);
}

function upstreamFailure(detail, label) {
  const code = AUTH_RE.test(detail) ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR';
  const suffix = detail ? `：${detail}` : '';
  return fail(code, `${label}失败${suffix}`);
}

function parseResponse(result, label) {
  if (result?.isError) throw upstreamFailure(contentText(result), label);
  if (result?.structuredContent != null) return result.structuredContent;
  const text = contentText(result);
  if (!text) throw fail('UPSTREAM_ERROR', `${label}失败：上游未返回内容`);
  try {
    return JSON.parse(text);
  } catch {
    throw fail('UPSTREAM_ERROR', `${label}失败：无法解析上游 JSON`);
  }
}

async function read(tool, args, ctx, label) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    throw upstreamFailure(String(error?.message ?? error ?? ''), label);
  }
  return parseResponse(result, label);
}

function extractList(data, keys, label) {
  if (Array.isArray(data)) return data;
  if (isObject(data)) {
    for (const key of keys) {
      if (Array.isArray(data[key])) return data[key];
    }
  }
  throw fail('UPSTREAM_ERROR', `${label}失败：响应中没有数组`);
}

function recordTitle(record) {
  if (!isObject(record)) return '';
  const direct = firstString(record, ['title', 'name', 'map_title', 'mapTitle']);
  if (direct) return direct;
  return isObject(record.map) ? firstString(record.map, ['title', 'name']) : '';
}

function recordId(record) {
  if (!isObject(record)) return '';
  const direct = firstString(record, ID_KEYS);
  if (direct) return direct;
  return isObject(record.map) ? firstString(record.map, ID_KEYS) : '';
}

function mapRef(title) {
  return `${ADAPTER_ID}@map=${encodeURIComponent(title)}`;
}

function decodeTitle(raw) {
  let title;
  try {
    title = decodeURIComponent(raw);
  } catch {
    throw fail('OBJECT_INVALID_REF', '地图名称编码无效');
  }
  if (!title.trim()) throw fail('OBJECT_INVALID_REF', '地图名称不能为空');
  return title;
}

async function callGetMap(id, ctx) {
  let lastError;
  for (const args of [{ map_id: id }, { mapId: id }, { id }]) {
    try {
      return await read(TOOLS.get, args, ctx, '读取地图');
    } catch (error) {
      lastError = error;
      const retryable = error.code === 'UPSTREAM_ERROR' && ARG_RE.test(error.message);
      if (!retryable) throw error;
    }
  }
  throw lastError;
}

function normalizeMap(raw) {
  let data = raw;
  if (isObject(data) && !recordTitle(data) && isObject(data.data) && !isObject(data.map)) {
    data = data.data;
  }
  if (!isObject(data) || !recordTitle(data)) {
    throw fail('UPSTREAM_ERROR', '读取地图失败：上游未返回有效地图');
  }
  return data;
}

async function fetchMapList(ctx) {
  const data = await read(TOOLS.list, {}, ctx, '列出地图');
  return extractList(data, ['maps', 'items', 'results', 'data'], '列出地图');
}

function findMapRecord(maps, title) {
  for (const record of maps) {
    if (recordTitle(record) === title) return record;
  }
  return null;
}

function mapRecordToRef(record) {
  if (!isObject(record)) throw fail('UPSTREAM_ERROR', '列出地图失败：存在无效记录');
  const title = recordTitle(record);
  if (!title) throw fail('UPSTREAM_ERROR', '列出地图失败：地图缺少标题');
  return { ref: mapRef(title), text: title };
}

async function resolveMapList(ctx) {
  const maps = await fetchMapList(ctx);
  return { type: 'map_list', data: { items: maps.map(mapRecordToRef) } };
}

async function resolveMap(title, ctx) {
  const maps = await fetchMapList(ctx);
  const record = findMapRecord(maps, title);
  if (!record) throw fail('OBJECT_NOT_FOUND', `未找到标题为“${title}”的地图`);
  const id = recordId(record);
  if (!id) throw fail('UPSTREAM_ERROR', '地图记录缺少 ID，无法读取内容');
  const raw = await callGetMap(id, ctx);
  return { type: 'map', data: normalizeMap(raw) };
}

export async function resolve(address, _options, ctx) {
  if (address === 'map_list=all') return resolveMapList(ctx);
  const match = /^map=(.+)$/.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '未知地址');
  return resolveMap(decodeTitle(match[1]), ctx);
}

function looksLikeMap(hit) {
  return isObject(hit) && (
    isObject(hit.map) ||
    hit.type === 'map' ||
    hit.kind === 'map' ||
    Array.isArray(hit.nodes) ||
    typeof hit.node_count === 'number' ||
    typeof hit.nodeCount === 'number'
  );
}

function hitInfo(hit) {
  const nested = isObject(hit.map) ? hit.map : {};
  const id = firstString(hit, ['map_id', 'mapId']) || firstString(nested, ID_KEYS);
  let title = firstString(hit, ['map_title', 'mapTitle']) || firstString(nested, ['title', 'name']);
  if (!title && looksLikeMap(hit)) title = firstString(hit, ['title', 'name']);
  return { id, title };
}

function hitDetail(hit, title) {
  const node = isObject(hit.node) ? hit.node : {};
  const detail = firstString(
    hit,
    ['snippet', 'excerpt', 'matched_text', 'match_text', 'text', 'content', 'title', 'name']
  ) || firstString(node, ['title', 'name', 'text', 'snippet']);
  return detail === title ? '' : detail;
}

function titleForId(id, ctx, cache) {
  if (!cache.has(id)) {
    cache.set(id, (async () => {
      const raw = await callGetMap(id, ctx);
      return recordTitle(normalizeMap(raw));
    })());
  }
  return cache.get(id);
}

async function hitToResult(hit, ctx, titleCache) {
  if (!isObject(hit)) return null;
  const info = hitInfo(hit);
  let title = info.title;
  if (!title && info.id) title = await titleForId(info.id, ctx, titleCache);
  if (!title) return null;
  const detail = hitDetail(hit, title);
  return {
    ref: mapRef(title),
    text: oneLine(detail ? `${title} · ${detail}` : title)
  };
}

async function buildResults(hits, limit, ctx) {
  const results = [];
  const seen = new Set();
  const titleCache = new Map();
  for (const hit of hits) {
    if (results.length >= limit) break;
    const item = await hitToResult(hit, ctx, titleCache);
    if (!item || seen.has(item.ref)) continue;
    seen.add(item.ref);
    results.push(item);
  }
  return results;
}

function searchLimit(options) {
  const value = Number(options?.recallLimit);
  if (!Number.isFinite(value) || value <= 0) return 10;
  return Math.min(Math.max(Math.trunc(value), 1), 50);
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: 'atlas-red-mind-maps',
  displayName: 'Atlas Red 思维导图',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['Q4 plan', 'meeting decisions', 'marketing branch']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = oneLine(query);
        if (!q) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'api', message: '查询不能为空' }
          };
        }
        const data = await read(TOOLS.search, { query: q }, ctx, '搜索地图');
        const hits = extractList(
          data,
          ['results', 'matches', 'items', 'maps', 'data'],
          '搜索地图'
        );
        const results = await buildResults(hits, searchLimit(options), ctx);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || '搜索地图失败' }
        };
      }
    }
  }
};
