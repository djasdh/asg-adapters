const ADAPTER_ID = 'gridhub-electricity-market-data-1363202d';
const SOURCE_ID = 'gridhub_get_map_snapshot';

const METRICS = {
  carbon: /carbon|co2|co₂|intensity|emission/i,
  price: /price|cost|tariff|clearing|spot|lmp/i,
};

const ALIASES = {
  gb: ['gb', 'gbr', 'uk', 'unitedkingdom', 'greatbritain'],
};

const ID_KEYS = ['id', 'zone_id', 'zoneId', 'code', 'slug', 'key', 'zone'];
const NAME_KEYS = ['name', 'zone_name', 'zoneName', 'title'];
const PREFERRED_CONTAINERS = ['zones', 'data', 'results', 'items', 'records', 'rows', 'snapshot'];

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function compact(value) {
  return String(value).toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function messageOf(error) {
  return error && typeof error.message === 'string' ? error.message : String(error);
}

function resultMessage(raw) {
  if (raw && raw.error && typeof raw.error.message === 'string') return raw.error.message;
  if (raw && Array.isArray(raw.content)) {
    for (const block of raw.content) {
      if (block && block.type === 'text' && typeof block.text === 'string') {
        return block.text.slice(0, 300);
      }
    }
  }
  return '上游工具返回错误';
}

function parsePayload(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('GridHub 返回为空');
  if (raw.isError) throw new Error(resultMessage(raw));
  if (raw.structuredContent !== undefined && raw.structuredContent !== null) {
    return raw.structuredContent;
  }
  if (Array.isArray(raw.content)) {
    for (const block of raw.content) {
      if (!block || block.type !== 'text' || typeof block.text !== 'string') continue;
      try {
        return JSON.parse(block.text);
      } catch {
        // 继续寻找可解析的文本块
      }
    }
  }
  throw new Error('GridHub 响应缺少可解析的结构化内容');
}

function entriesFromArray(array) {
  return array.filter(isObject).map((row) => ({ row, key: '' }));
}

function namedContainer(value) {
  if (!isObject(value)) return null;
  for (const name of PREFERRED_CONTAINERS) {
    const candidate = value[name];
    if (Array.isArray(candidate) && candidate.some(isObject)) return entriesFromArray(candidate);
    if (isObject(candidate)) {
      const values = Object.values(candidate);
      if (values.length > 0 && values.every(isObject)) {
        return Object.entries(candidate).map(([key, row]) => ({ row, key }));
      }
    }
  }
  return null;
}

function collectArrays(value, depth, output) {
  if (depth > 4 || !value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    output.push(value);
    return;
  }
  for (const child of Object.values(value)) collectArrays(child, depth + 1, output);
}

function zoneScore(row) {
  let score = 0;
  for (const key of ID_KEYS) if (key in row) score += 2;
  for (const key of Object.keys(row)) if (/price|carbon|demand|zone|region/i.test(key)) score += 1;
  return score;
}

function scoreArray(array) {
  let score = 0;
  for (const row of array) if (isObject(row)) score += zoneScore(row);
  return score;
}

function extractEntries(payload) {
  if (Array.isArray(payload)) return entriesFromArray(payload);
  if (!isObject(payload)) throw new Error('GridHub 快照格式无法识别');
  const named = namedContainer(payload);
  if (named) return named;
  const arrays = [];
  collectArrays(payload, 0, arrays);
  let best = null;
  let bestScore = 0;
  for (const array of arrays) {
    const score = scoreArray(array);
    if (score > bestScore) {
      best = array;
      bestScore = score;
    }
  }
  return best ? entriesFromArray(best) : [];
}

function zoneId(entry) {
  const row = entry.row;
  for (const key of ID_KEYS) {
    const value = row[key];
    if (typeof value === 'string' || typeof value === 'number') {
      const text = String(value).trim();
      if (text) return text;
    }
  }
  if (isObject(row.zone)) {
    for (const key of ['id', 'code', 'slug', 'key']) {
      const value = row.zone[key];
      if (typeof value === 'string' || typeof value === 'number') return String(value);
    }
  }
  return entry.key ? String(entry.key) : '';
}

function zoneName(entry) {
  const row = entry.row;
  for (const key of NAME_KEYS) {
    const value = row[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  if (typeof row.zone === 'string' && row.zone.trim()) return row.zone.trim();
  return zoneId(entry) || '未命名区域';
}

function zoneCandidates(entry) {
  const values = new Set();
  for (const key of [...ID_KEYS, ...NAME_KEYS, 'region', 'country', 'source']) {
    const value = entry.row[key];
    if (typeof value === 'string' || typeof value === 'number') values.add(compact(value));
  }
  if (entry.key) values.add(compact(entry.key));
  return values;
}

function findEntry(entries, wanted) {
  const normalized = compact(wanted);
  for (const entry of entries) {
    if (zoneCandidates(entry).has(normalized)) return entry;
  }
  const aliases = ALIASES[normalized];
  if (!aliases) return null;
  for (const entry of entries) {
    const candidates = zoneCandidates(entry);
    if (aliases.some((alias) => candidates.has(alias))) return entry;
  }
  return null;
}

function scanMetrics(value, pattern, path, output, depth) {
  if (value === null || depth > 5 || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) scanMetrics(item, pattern, path, output, depth + 1);
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    if (pattern.test(key)) {
      output[`${path}${key}`] = child;
      continue;
    }
    scanMetrics(child, pattern, `${path}${key}.`, output, depth + 1);
  }
}

function pickMetrics(row, pattern) {
  const output = {};
  scanMetrics(row, pattern, '', output, 0);
  return output;
}

async function loadEntries(ctx) {
  if (!ctx || !ctx.mcp || typeof ctx.mcp.call !== 'function') {
    throw new Error('MCP 调用能力不可用');
  }
  let raw;
  try {
    raw = await ctx.mcp.call(SOURCE_ID, {});
  } catch (error) {
    throw new Error(`GridHub 调用失败: ${messageOf(error)}`);
  }
  const entries = extractEntries(parsePayload(raw));
  if (entries.length === 0) {
    throw Object.assign(new Error('GridHub 快照未返回区域数据'), { code: 'OBJECT_NOT_FOUND' });
  }
  return entries;
}

function invalidRef() {
  return Object.assign(new Error('地址应为 carbon=<zone_id> 或 price=<zone_id>'), {
    code: 'OBJECT_INVALID_REF',
  });
}

function notFound(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_NOT_FOUND' });
}

export async function resolve(address, context, ctx) {
  const match = /^(carbon|price)=(.+)$/.exec(String(address));
  if (!match) throw invalidRef();
  let wanted;
  try {
    wanted = decodeURIComponent(match[2]).trim();
  } catch {
    throw invalidRef();
  }
  if (!wanted) throw invalidRef();
  const entries = await loadEntries(ctx);
  const entry = findEntry(entries, wanted);
  if (!entry) throw notFound(`未找到电网区域: ${wanted}`);
  const readings = pickMetrics(entry.row, METRICS[match[1]]);
  if (Object.keys(readings).length === 0) {
    throw notFound(`区域 ${wanted} 的当前快照没有 ${match[1]} 数据`);
  }
  return {
    type: match[1],
    data: {
      zone: { id: zoneId(entry) || wanted, name: zoneName(entry) },
      metric: match[1],
      readings,
    },
  };
}

function queryTokens(query) {
  if (typeof query !== 'string') return [];
  return query.trim().toLowerCase().split(/\s+/).filter(Boolean);
}

function entryBlob(entry) {
  let serialized = '';
  try {
    serialized = JSON.stringify(entry.row);
  } catch {
    serialized = '';
  }
  return `${zoneId(entry)} ${zoneName(entry)} ${entry.key} ${serialized}`.toLowerCase();
}

function normalizeLimit(value) {
  const limit = Math.floor(Number(value));
  if (!Number.isFinite(limit) || limit < 1) return 10;
  return Math.min(limit, 50);
}

function resultText(entry, id) {
  let summary = '';
  try {
    summary = JSON.stringify(entry.row);
  } catch {
    summary = '';
  }
  return `${zoneName(entry)} [${id}] ${summary}`.replace(/\s+/g, ' ').trim().slice(0, 600);
}

async function runSearch(query, options, ctx) {
  const started = Date.now();
  try {
    const tokens = queryTokens(query);
    if (tokens.length === 0) throw new Error('查询词不能为空');
    const entries = await loadEntries(ctx);
    const limit = normalizeLimit(options && options.recallLimit);
    const results = [];
    for (const entry of entries) {
      if (results.length >= limit) break;
      const blob = entryBlob(entry);
      if (!tokens.every((token) => blob.includes(token))) continue;
      const id = zoneId(entry);
      if (!id) continue;
      results.push({
        ref: `${ADAPTER_ID}@price=${encodeURIComponent(id)}`,
        text: resultText(entry, id),
      });
    }
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: messageOf(error) },
    };
  }
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: 'gridhub',
  displayName: 'GridHub 区域检索',
  capabilities: () => [
    { category: 'general', requiresQuery: true, examples: ['gb', 'carbon', 'price'] },
  ],
  runtime: { kind: 'search', search: runSearch },
};
