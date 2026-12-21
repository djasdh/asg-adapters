const ADAPTER_ID = 'com-mambabuilt-ticketmaster-event-pr-182b2725';
const TOOL_NAME = 'get_ticketmaster_event_prices';
const EVENT_REF = /^event=([A-Za-z0-9_-]{1,100})$/;
const EVENT_ID = /^[A-Za-z0-9_-]{1,100}$/;
const ID_KEYS = ['event_id', 'eventId', 'ticketmaster_event_id', 'id'];
const TITLE_KEYS = ['name', 'event_name', 'eventName', 'title'];
const CONTAINER_KEYS = ['rows', 'items', 'events', 'results', 'data'];
const AUTH_RE = /APIFY_TOKEN|token|401|unauthori[sz]ed|invalid.{0,20}(?:key|token)|api[_ ]?key|credential/i;
const MISSING_KEY = '缺少 TICKETMASTER_API_KEY（Ticketmaster Discovery Consumer Key），无法读取活动。';
const TOOL_FAILED = 'Ticketmaster 活动价格工具调用失败';
const DEFAULT_SEARCH_ROWS = 10;
const MAX_SEARCH_ROWS = 50;

function isRecord(value) {
  if (value === null) return false;
  if (typeof value !== 'object') return false;
  return !Array.isArray(value);
}

function adapterError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function messageOf(error) {
  if (error instanceof Error) return error.message;
  return String(error);
}

function parseJsonText(text) {
  let source = text.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(source);
  if (fenced) source = fenced[1].trim();
  try {
    return JSON.parse(source);
  } catch {
    return parseEmbeddedJson(source);
  }
}

function parseEmbeddedJson(source) {
  const starts = [source.indexOf('['), source.indexOf('{')].filter(isIndex);
  const ends = [source.lastIndexOf(']'), source.lastIndexOf('}')];
  const start = Math.min(...starts);
  const end = Math.max(...ends);
  if (!Number.isFinite(start)) return null;
  if (end <= start) return null;
  try {
    return JSON.parse(source.slice(start, end + 1));
  } catch {
    return null;
  }
}

function isIndex(value) {
  return value >= 0;
}

function rowsFromValue(value) {
  if (Array.isArray(value)) return value;
  if (value === null) return null;
  if (typeof value !== 'object') return null;
  for (const key of CONTAINER_KEYS) {
    const found = rowsInField(value[key]);
    if (found) return found;
  }
  return null;
}

function rowsInField(child) {
  if (Array.isArray(child)) return child;
  if (child === null) return null;
  if (typeof child !== 'object') return null;
  return rowsFromValue(child);
}

function rowsFromResult(result) {
  if (!result) return null;
  const structured = rowsFromValue(result.structuredContent);
  if (structured) return structured;
  const content = Array.isArray(result.content) ? result.content : [];
  for (const block of content) {
    const rows = rowsFromBlock(block);
    if (rows) return rows;
  }
  return null;
}

function rowsFromBlock(block) {
  if (!block) return null;
  if (block.type !== 'text') return null;
  if (typeof block.text !== 'string') return null;
  const parsed = parseJsonText(block.text);
  return rowsFromValue(parsed);
}

function eventId(row) {
  if (!isRecord(row)) return null;
  for (const key of ID_KEYS) {
    const value = row[key];
    if (typeof value !== 'string') continue;
    const id = value.trim();
    if (id) return id;
  }
  return null;
}

function firstString(row, keys) {
  if (!isRecord(row)) return null;
  for (const key of keys) {
    const value = row[key];
    if (typeof value !== 'string') continue;
    const text = value.replace(/\s+/g, ' ').trim();
    if (text) return text;
  }
  return null;
}

function stringifyRow(row) {
  try {
    return JSON.stringify(row);
  } catch {
    return '';
  }
}

function rowText(row, id) {
  const title = firstString(row, TITLE_KEYS);
  const label = title === null ? id : title;
  return `${label} [${id}] ${stringifyRow(row)}`.replace(/\s+/g, ' ').slice(0, 800);
}

function isTextBlock(block) {
  if (!block) return false;
  if (block.type !== 'text') return false;
  return typeof block.text === 'string';
}

function textParts(content) {
  if (!Array.isArray(content)) return [];
  const parts = [];
  for (const block of content) {
    if (isTextBlock(block)) parts.push(block.text);
  }
  return parts;
}

function toolErrorText(result) {
  const text = textParts(result?.content).join(' ').replace(/\s+/g, ' ').trim();
  if (text) return text;
  return TOOL_FAILED;
}

function toolFailure(result, fallbackCode) {
  const message = toolErrorText(result);
  if (AUTH_RE.test(message)) return adapterError(message, 'OBJECT_AUTH_REQUIRED');
  return adapterError(message, fallbackCode);
}

function ticketmasterKey() {
  const value = process.env.TICKETMASTER_API_KEY;
  if (typeof value !== 'string') return null;
  const key = value.trim();
  if (!key) return null;
  return key;
}

async function callTool(args, ctx) {
  try {
    return await ctx.mcp.call(TOOL_NAME, args);
  } catch (error) {
    throw adapterError(`无法调用 Ticketmaster 活动价格工具：${messageOf(error)}`, 'OBJECT_UPSTREAM');
  }
}

function findEventRow(rows, id) {
  for (const row of rows) {
    if (eventId(row) === id) return row;
  }
  return null;
}

export async function resolve(address, context, ctx) {
  const match = EVENT_REF.exec(address);
  if (match === null) {
    throw adapterError('未知地址，应为 event=<Ticketmaster 活动 ID>', 'OBJECT_INVALID_REF');
  }
  const id = match[1];
  const key = ticketmasterKey();
  if (key === null) throw adapterError(MISSING_KEY, 'OBJECT_AUTH_REQUIRED');
  const result = await callTool({ event_ids: [id], api_key: key }, ctx);
  if (result?.isError) throw toolFailure(result, 'OBJECT_UPSTREAM');
  const rows = rowsFromResult(result);
  if (rows === null) throw adapterError('上游响应中未找到活动行数组', 'OBJECT_UPSTREAM');
  const row = findEventRow(rows, id);
  if (row === null) throw adapterError(`未找到活动 ${id}`, 'OBJECT_NOT_FOUND');
  return { type: 'event', data: row };
}

function normalizeQuery(query) {
  if (typeof query !== 'string') return '';
  return query.replace(/\s+/g, ' ').trim();
}

function recallLimit(options) {
  const value = Number(options?.recallLimit);
  if (!Number.isFinite(value)) return DEFAULT_SEARCH_ROWS;
  if (value <= 0) return DEFAULT_SEARCH_ROWS;
  return Math.min(Math.trunc(value), MAX_SEARCH_ROWS);
}

function buildSearchArgs(query, options, key) {
  return {
    api_key: key,
    keywords: [query],
    country_code: 'any',
    max_events_per_search: recallLimit(options),
  };
}

function toSearchResults(rows, limit) {
  const results = [];
  for (const row of rows) {
    const id = eventId(row);
    if (id === null) continue;
    if (!EVENT_ID.test(id)) continue;
    results.push({ ref: `${ADAPTER_ID}@event=${id}`, text: rowText(row, id) });
    if (results.length >= limit) break;
  }
  return results;
}

function searchFailure(started, message) {
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: { kind: 'api', message },
  };
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: 'ticketmaster-event-prices',
  displayName: 'Ticketmaster 活动与票价',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Coldplay', 'Chicago Bulls', 'Taylor Swift'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const text = normalizeQuery(query);
      if (text === '') return searchFailure(started, '查询不能为空');
      const key = ticketmasterKey();
      if (key === null) return searchFailure(started, MISSING_KEY);
      try {
        const result = await ctx.mcp.call(TOOL_NAME, buildSearchArgs(text, options, key));
        if (result?.isError) return searchFailure(started, toolErrorText(result));
        const rows = rowsFromResult(result);
        if (rows === null) return searchFailure(started, '上游响应中未找到活动行数组');
        const results = toSearchResults(rows, recallLimit(options));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return searchFailure(started, `上游调用失败：${messageOf(error)}`);
      }
    },
  },
};
