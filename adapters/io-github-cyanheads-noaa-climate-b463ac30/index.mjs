const ADAPTER = 'io-github-cyanheads-noaa-climate-b463ac30';

const TOOLS = {
  listDatasets: 'noaa_climate_list_datasets',
  getStation: 'noaa_climate_get_station',
  dailySummaries: 'noaa_climate_get_daily_summaries',
  stormEvents: 'noaa_climate_search_storm_events',
  disasters: 'noaa_climate_get_billion_dollar_disasters',
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DATASET_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
const STATION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9:_.-]*$/;
const MAX_PAGES = 5;
const MAX_SOURCE_HITS = 50;

const ROW_KEYS = [
  'datasets', 'observations', 'records', 'daily', 'rows',
  'events', 'stormEvents', 'storms', 'disasters', 'results', 'items', 'data',
];
const OBS_KEYS = ['observations', 'records', 'daily', 'rows', 'results', 'items', 'data'];
const TITLE_KEYS = [
  'name', 'title', 'datasetName', 'stationName', 'eventType', 'EVENT_TYPE',
  'disasterName', 'label', 'description', 'summary',
];
const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'about', 'into', 'of', 'in', 'on', 'at', 'to', 'a', 'an',
]);

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function present(value) {
  return value !== undefined && value !== null && value !== '';
}

function taggedError(message, code) {
  return Object.assign(new Error(message), { code });
}

function invalid(message) {
  return taggedError(message, 'OBJECT_INVALID_REF');
}

function notFound(message) {
  return taggedError(message, 'OBJECT_NOT_FOUND');
}

function singleLine(value, max = 280) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function pick(row, names) {
  for (const name of names) {
    const value = row?.[name];
    if (present(value)) return value;
  }
  return undefined;
}

function idOf(row, names) {
  const value = pick(row, names);
  if (value === null || value === undefined || typeof value === 'object') return '';
  return String(value).trim();
}

function parsePayload(result) {
  const structured = result?.structuredContent;
  if (isObject(structured)) return structured;
  if (typeof structured === 'string' && structured.trim()) {
    try {
      return JSON.parse(structured);
    } catch {
      return { text: structured };
    }
  }
  const text = (result?.content ?? [])
    .filter((item) => item?.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n')
    .trim();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function errorText(result) {
  const parts = (result?.content ?? [])
    .filter((item) => typeof item?.text === 'string')
    .map((item) => item.text);
  return singleLine(parts.join(' ') || '上游返回错误', 500);
}

async function call(tool, args, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (err) {
    throw taggedError(`调用上游工具 ${tool} 失败：${err?.message ?? err}`, 'OBJECT_UPSTREAM_ERROR');
  }
  if (!result?.isError) return parsePayload(result);
  const message = errorText(result);
  if (/token|unauthori[sz]ed|forbidden|permission|\b401\b|\b403\b|NOAA_CDO_TOKEN/i.test(message)) {
    throw taggedError(`上游需要 NOAA CDO 凭据或权限：${message}`, 'OBJECT_AUTH_REQUIRED');
  }
  throw taggedError(`上游读取失败：${message}`, 'OBJECT_UPSTREAM_ERROR');
}

function findObjectArray(value, depth) {
  if (depth > 4) return null;
  if (Array.isArray(value)) {
    return value.some(isObject) ? value.filter(isObject) : null;
  }
  if (!isObject(value)) return null;
  for (const child of Object.values(value)) {
    const found = findObjectArray(child, depth + 1);
    if (found) return found;
  }
  return null;
}

function rowsOf(data, preferred = []) {
  if (Array.isArray(data)) return data.filter(isObject);
  for (const key of preferred) {
    const value = data?.[key];
    if (Array.isArray(value)) return value.filter(isObject);
  }
  for (const key of ROW_KEYS) {
    const value = data?.[key];
    if (Array.isArray(value) && value.some(isObject)) return value.filter(isObject);
  }
  return findObjectArray(data, 0) ?? [];
}

function nextOffsetOf(data, depth = 0) {
  if (depth > 3 || !isObject(data)) return null;
  const value = pick(data, ['nextOffset', 'next_offset', 'next']);
  if (present(value)) {
    return isObject(value) ? (pick(value, ['offset', 'nextOffset']) ?? null) : value;
  }
  return nextOffsetOf(data.pagination ?? data.page ?? data.meta, depth + 1);
}

function validYear(year) {
  return Number.isInteger(year) && year >= 1950 && year <= 2100;
}

function validDate(text) {
  if (!DATE_RE.test(text)) return false;
  const date = new Date(`${text}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return false;
  return date.toISOString().slice(0, 10) === text;
}

function datasetId(row) {
  return idOf(row, ['id', 'datasetId', 'datasetid', 'dataset_id']);
}

function rowText(row, max = 260) {
  const parts = [];
  for (const key of TITLE_KEYS) {
    const value = row?.[key];
    if ((typeof value === 'string' || typeof value === 'number') && String(value).trim()) {
      parts.push(String(value).trim());
    }
  }
  if (parts.length === 0 && isObject(row)) {
    for (const [key, value] of Object.entries(row)) {
      if (parts.length >= 6) break;
      if (present(value) && typeof value !== 'object') parts.push(`${key}=${value}`);
    }
  }
  return singleLine(parts.join(' · ') || '（无文本字段）', max);
}

async function listDatasets(ctx) {
  const data = await call(TOOLS.listDatasets, {}, ctx);
  return { data, rows: rowsOf(data, ['datasets']) };
}

async function getDataset(id, ctx) {
  const { rows } = await listDatasets(ctx);
  const wanted = id.toLowerCase();
  const row = rows.find((item) => datasetId(item).toLowerCase() === wanted);
  if (!row) throw notFound(`未找到数据集 ${id}`);
  return { ...row, id: datasetId(row) || id };
}

function unwrapSubject(data, keys) {
  let current = data;
  for (let depth = 0; depth < 3; depth += 1) {
    if (!isObject(current)) break;
    let next = null;
    for (const key of keys) {
      if (isObject(current[key])) {
        next = current[key];
        break;
      }
    }
    if (!next) break;
    current = next;
  }
  return current;
}

async function getStation(id, ctx) {
  const data = await call(TOOLS.getStation, { stationId: id }, ctx);
  const row = unwrapSubject(data, ['station', 'result', 'data', 'item']);
  if (!isObject(row) || Object.keys(row).length === 0) throw notFound(`未找到站点 ${id}`);
  return { ...row, id: idOf(row, ['id', 'stationId', 'stationid', 'station_id']) || id };
}

async function fetchObservation(base, ctx) {
  const first = await call(TOOLS.dailySummaries, base, ctx);
  let rows = rowsOf(first, OBS_KEYS);
  let next = nextOffsetOf(first);
  let pages = 1;
  while (next !== null && pages < MAX_PAGES) {
    const page = await call(TOOLS.dailySummaries, { ...base, offset: next }, ctx);
    rows = rows.concat(rowsOf(page, OBS_KEYS));
    const after = nextOffsetOf(page);
    if (after === null || String(after) === String(next)) {
      next = null;
      break;
    }
    next = after;
    pages += 1;
  }
  return { first, rows, truncated: next !== null };
}

function observationData(first, stationId, start, end, rows, truncated) {
  const data = { stationId, startDate: start, endDate: end };
  for (const key of ['stationName', 'name', 'units', 'dataTypes', 'latitude', 'longitude']) {
    if (first?.[key] !== undefined) data[key] = first[key];
  }
  data.rows = rows;
  data.count = rows.length;
  data.truncated = truncated;
  return data;
}

async function fetchStormRows(year, ctx) {
  const data = await call(TOOLS.stormEvents, { year }, ctx);
  return { data, rows: rowsOf(data, ['events', 'stormEvents', 'storms']) };
}

async function fetchDisasterRows(ctx) {
  const data = await call(TOOLS.disasters, {}, ctx);
  return { data, rows: rowsOf(data, ['disasters', 'events', 'records']) };
}

function validateObservationParts(match) {
  const parts = match[1].split('|');
  if (parts.length !== 3) throw invalid('观测地址应为 站点ID|起始日|结束日');
  const [stationId, start, end] = parts;
  if (!STATION_ID_RE.test(stationId)) throw invalid('站点 ID 格式无效');
  if (!validDate(start) || !validDate(end)) throw invalid('观测日期应为有效的 YYYY-MM-DD');
  if (start > end) throw invalid('起始日不能晚于结束日');
  return { stationId, start, end };
}

async function resolveDataset(match, ctx) {
  const id = match[1];
  if (!DATASET_ID_RE.test(id)) throw invalid('数据集 ID 格式无效');
  const data = await getDataset(id, ctx);
  return {
    type: 'dataset',
    data,
    links: {
      collection: { ref: `${ADAPTER}@collection=datasets`, text: '全部数据集' },
    },
  };
}

async function resolveStation(match, ctx) {
  const id = match[1];
  if (!STATION_ID_RE.test(id)) throw invalid('站点 ID 格式无效');
  return { type: 'station', data: await getStation(id, ctx) };
}

async function resolveObservation(match, ctx) {
  const { stationId, start, end } = validateObservationParts(match);
  const base = { stationId, startDate: start, endDate: end };
  const { first, rows, truncated } = await fetchObservation(base, ctx);
  if (rows.length === 0) throw notFound(`站点 ${stationId} 在 ${start} 至 ${end} 没有观测记录`);
  return {
    type: 'observation',
    data: observationData(first, stationId, start, end, rows, truncated),
    links: {
      station: { ref: `${ADAPTER}@station=${stationId}`, text: '站点元数据' },
    },
  };
}

async function resolveStorm(match, ctx) {
  const year = Number(match[1]);
  const index = Number(match[2]);
  if (!validYear(year) || !Number.isSafeInteger(index)) throw invalid('风暴地址格式无效');
  const { rows } = await fetchStormRows(year, ctx);
  if (index >= rows.length) throw notFound(`${year} 年风暴事件中不存在序号 ${index}`);
  return {
    type: 'storm',
    data: { ...rows[index], year, index },
    links: {
      collection: { ref: `${ADAPTER}@collection=storms:${year}`, text: `${year} 年风暴事件` },
    },
  };
}

async function resolveDisaster(match, ctx) {
  const index = Number(match[1]);
  if (!Number.isSafeInteger(index)) throw invalid('灾害序号格式无效');
  const { rows } = await fetchDisasterRows(ctx);
  if (index >= rows.length) throw notFound(`十亿美元级灾害档案中不存在序号 ${index}`);
  return {
    type: 'disaster',
    data: { ...rows[index], index },
    links: {
      collection: { ref: `${ADAPTER}@collection=disasters`, text: '全部十亿美元级灾害' },
    },
  };
}

function datasetItems(rows) {
  const items = [];
  for (const row of rows) {
    const id = datasetId(row);
    if (!DATASET_ID_RE.test(id)) continue;
    items.push({ ref: `${ADAPTER}@dataset=${id}`, text: rowText(row) });
  }
  return items;
}

async function datasetCollection(ctx) {
  const { rows } = await listDatasets(ctx);
  const items = datasetItems(rows);
  return { type: 'collection', data: { items, total: items.length } };
}

async function disasterCollection(ctx) {
  const { rows } = await fetchDisasterRows(ctx);
  const items = rows.map((row, index) => ({
    ref: `${ADAPTER}@disaster=${index}`,
    text: rowText(row),
  }));
  return { type: 'collection', data: { items, total: items.length } };
}

async function stormCollection(year, ctx) {
  if (!validYear(year)) throw invalid('风暴年份超出支持范围');
  const { rows } = await fetchStormRows(year, ctx);
  const items = rows.map((row, index) => ({
    ref: `${ADAPTER}@storm=${year}-${index}`,
    text: rowText(row),
  }));
  return { type: 'collection', data: { items, total: items.length } };
}

async function resolveCollection(match, ctx) {
  const spec = match[1];
  if (spec === 'datasets') return datasetCollection(ctx);
  if (spec === 'disasters') return disasterCollection(ctx);
  const storm = /^storms:(\d{4})$/.exec(spec);
  if (storm) return stormCollection(Number(storm[1]), ctx);
  throw invalid(`未知集合：${spec}`);
}

const HANDLERS = [
  [/^collection=(.+)$/, resolveCollection],
  [/^dataset=([^|]+)$/, resolveDataset],
  [/^station=([^|]+)$/, resolveStation],
  [/^observation=(.+)$/, resolveObservation],
  [/^storm=(\d{4})-(\d+)$/, resolveStorm],
  [/^disaster=(\d+)$/, resolveDisaster],
];

export async function resolve(address, context, ctx) {
  if (context?.signal?.aborted) throw taggedError('请求已取消', 'OBJECT_ABORTED');
  const input = String(address ?? '');
  for (const [pattern, handler] of HANDLERS) {
    const match = pattern.exec(input);
    if (match) return handler(match, ctx);
  }
  throw invalid(`未知地址：${input}`);
}

function tokenize(query) {
  return String(query ?? '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 1 && !STOP_WORDS.has(token));
}

function extractYear(query) {
  const match = /(?:^|\D)((?:19|20)\d{2})(?:\D|$)/.exec(String(query ?? ''));
  if (!match) return null;
  const year = Number(match[1]);
  return validYear(year) ? year : null;
}

function matchesAll(row, words) {
  const haystack = JSON.stringify(row).toLowerCase();
  return words.every((word) => haystack.includes(word));
}

async function searchDatasetRows(words, ctx) {
  const { rows } = await listDatasets(ctx);
  const out = [];
  for (const row of rows) {
    if (out.length >= MAX_SOURCE_HITS) break;
    if (!matchesAll(row, words)) continue;
    const id = datasetId(row);
    if (!DATASET_ID_RE.test(id)) continue;
    out.push({ ref: `${ADAPTER}@dataset=${id}`, text: singleLine(`${id} · ${rowText(row)}`, 300) });
  }
  return out;
}

async function searchStormRows(year, words, ctx) {
  const { rows } = await fetchStormRows(year, ctx);
  const out = [];
  for (let index = 0; index < rows.length && out.length < MAX_SOURCE_HITS; index += 1) {
    if (!matchesAll(rows[index], words)) continue;
    out.push({ ref: `${ADAPTER}@storm=${year}-${index}`, text: rowText(rows[index], 300) });
  }
  return out;
}

async function searchDisasterRows(words, ctx) {
  const { rows } = await fetchDisasterRows(ctx);
  const out = [];
  for (let index = 0; index < rows.length && out.length < MAX_SOURCE_HITS; index += 1) {
    if (!matchesAll(rows[index], words)) continue;
    out.push({ ref: `${ADAPTER}@disaster=${index}`, text: rowText(rows[index], 300) });
  }
  return out;
}

async function searchSources(query, ctx) {
  const words = tokenize(query);
  const year = extractYear(query);
  const tasks = [['datasets', () => searchDatasetRows(words, ctx)]];
  if (year !== null) {
    const stormWords = words.filter((word) => word !== String(year));
    tasks.push(['storms', () => searchStormRows(year, stormWords, ctx)]);
  }
  tasks.push(['disasters', () => searchDisasterRows(words, ctx)]);
  const hits = [];
  const errors = [];
  for (const [name, task] of tasks) {
    try {
      const found = await task();
      hits.push(...found);
    } catch (err) {
      errors.push(`${name}: ${err?.message ?? err}`);
    }
  }
  return { hits, totalTasks: tasks.length, errors };
}

async function search(query, options, ctx) {
  const started = Date.now();
  const words = tokenize(query);
  if (words.length === 0) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: '查询需包含英文或数字关键词' },
    };
  }
  const { hits, totalTasks, errors } = await searchSources(String(query), ctx);
  if (hits.length === 0 && errors.length === totalTasks) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: singleLine(errors[0] || '上游查询失败', 300) },
    };
  }
  const limit = Math.max(1, Math.min(Number(options?.recallLimit) || 10, 50));
  return {
    ok: true,
    latencyMs: Date.now() - started,
    results: hits.slice(0, limit),
  };
}

export const engine = {
  id: `gateway.search:${ADAPTER}`,
  group: 'gateway.search',
  name: ADAPTER,
  displayName: 'NOAA 气候数据',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['2023 hurricane', 'drought 2012', 'GHCND'],
    },
  ],
  runtime: { kind: 'search', search },
};
