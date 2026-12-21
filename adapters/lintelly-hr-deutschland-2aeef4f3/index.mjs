const ADAPTER_ID = 'lintelly-hr-deutschland-2aeef4f3';

const READ_TOOLS = {
  contract: 'vertragsbaustein',
  law: 'rechtswert'
};

const SEARCHERS = [
  { type: 'contract', tool: 'vertragsbausteine_suchen' },
  { type: 'law', tool: 'rechtswerte_suchen' }
];

const LIST_KEYS = ['treffer', 'ergebnisse', 'results', 'items', 'bausteine', 'werte', 'daten'];
const NESTED_KEYS = ['ergebnis', 'data', 'result'];
const ID_KEYS = ['schluessel', 'key', 'id', 'slug', 'kennung', 'nummer', 'nr'];
const TITLE_KEYS = ['titel', 'title', 'name', 'bezeichnung', 'ueberschrift', 'schlagzeile'];
const SNIPPET_KEYS = ['kurztext', 'beschreibung', 'text', 'inhalt', 'zusammenfassung', 'vorschau', 'ergebnis', 'wert'];

function bad(message, code) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function oneLine(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

function clip(text, length) {
  return text.length > length ? `${text.slice(0, length - 1)}…` : text;
}

function messageOf(error) {
  if (error && error.message) return String(error.message);
  return String(error);
}

function contentText(result) {
  const parts = result && Array.isArray(result.content) ? result.content : [];
  const texts = [];
  for (const part of parts) {
    if (part && part.type === 'text' && typeof part.text === 'string') texts.push(part.text);
  }
  return texts.join('\n');
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function textPayload(text) {
  if (text) return { ergebnis: text };
  bad('上游返回空响应', 'OBJECT_UPSTREAM_ERROR');
}

function payload(result) {
  if (result && isRecord(result.structuredContent)) return result.structuredContent;
  const text = contentText(result).trim();
  const parsed = parseJson(text);
  if (isRecord(parsed)) return parsed;
  if (Array.isArray(parsed)) return parsed;
  return textPayload(text);
}

function isMissingText(text) {
  return /nicht gefunden|unbekannt|not found|unknown|existiert nicht|kein(?:e|en)?\s/i.test(text);
}

function isInputError(result) {
  const text = contentText(result).toLowerCase();
  return /required|missing|invalid|unexpected|schema|eingabe|parameter|argument|erwartet|fehlt|ungültig|unbekannt|unknown/.test(text);
}

function throwUpstream(result) {
  const text = oneLine(contentText(result));
  if (isMissingText(text)) bad('上游未找到该对象', 'OBJECT_NOT_FOUND');
  const suffix = text ? `：${clip(text, 180)}` : '';
  bad(`上游读取失败${suffix}`, 'OBJECT_UPSTREAM_ERROR');
}

async function callWithVariants(tool, variants, ctx) {
  let last = null;
  for (const args of variants) {
    const result = await ctx.mcp.call(tool, args);
    if (!result || !result.isError) return payload(result);
    last = result;
    if (!isInputError(result)) break;
  }
  throwUpstream(last);
}

async function read(tool, variants, ctx) {
  try {
    return await callWithVariants(tool, variants, ctx);
  } catch (error) {
    if (error && error.code) throw error;
    bad(`上游调用失败：${clip(oneLine(messageOf(error)), 180)}`, 'OBJECT_UPSTREAM_ERROR');
  }
}

function decodePart(raw) {
  try {
    const value = decodeURIComponent(raw);
    if (value && !/\s/.test(value)) return value;
  } catch {
    // 非法百分号编码按无效地址处理
  }
  bad('地址中的 ID 无效', 'OBJECT_INVALID_REF');
}

function parseRef(address) {
  const match = /^(contract|law)=([^\s@]+)$/.exec(String(address ?? ''));
  if (!match) bad('未知地址', 'OBJECT_INVALID_REF');
  return { type: match[1], id: decodePart(match[2]) };
}

function getterVariants(id) {
  return [{ schluessel: id }, { id }, { key: id }];
}

function searchVariants(query) {
  return [{ suchbegriff: query }, { suche: query }, { query }, { begriff: query }];
}

export async function resolve(address, _options, ctx) {
  const { type, id } = parseRef(address);
  const data = await read(READ_TOOLS[type], getterVariants(id), ctx);
  if (!isRecord(data)) bad('上游返回的数据不是对象', 'OBJECT_UPSTREAM_ERROR');
  return { type, data };
}

function findList(object) {
  for (const key of LIST_KEYS) {
    if (Array.isArray(object[key])) return object[key];
  }
  return null;
}

function extractItems(raw) {
  if (Array.isArray(raw)) return raw;
  if (!isRecord(raw)) return null;
  const direct = findList(raw);
  if (direct !== null) return direct;
  return findNested(raw);
}

function findNested(object) {
  for (const key of NESTED_KEYS) {
    const found = extractItems(object[key]);
    if (found !== null) return found;
  }
  return null;
}

function pickValue(object, keys) {
  for (const key of keys) {
    const value = object[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function scalarText(value) {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number') return String(value);
  return '';
}

function refOf(type, id) {
  return `${ADAPTER_ID}@${type}=${encodeURIComponent(id)}`;
}

function itemToResult(type, item) {
  if (!isRecord(item)) return null;
  const id = scalarText(pickValue(item, ID_KEYS));
  if (!id) return null;
  const title = scalarText(pickValue(item, TITLE_KEYS));
  const snippet = scalarText(pickValue(item, SNIPPET_KEYS));
  const separator = title && snippet ? ' — ' : '';
  const text = oneLine(`${title}${separator}${snippet}`);
  if (!text) return null;
  return { ref: refOf(type, id), text: clip(text, 320) };
}

function normalizeLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 12;
  return Math.max(1, Math.min(50, Math.floor(number)));
}

async function searchOne(searcher, query, limit, ctx) {
  const raw = await read(searcher.tool, searchVariants(query), ctx);
  const items = extractItems(raw);
  if (items === null) bad('上游搜索结果缺少可识别的结果列表', 'OBJECT_UPSTREAM_ERROR');
  const results = [];
  for (const item of items) {
    const result = itemToResult(searcher.type, item);
    if (result) results.push(result);
    if (results.length >= limit) break;
  }
  return results;
}

function uniqueResults(list) {
  const seen = new Set();
  const output = [];
  for (const item of list) {
    if (seen.has(item.ref)) continue;
    seen.add(item.ref);
    output.push(item);
  }
  return output;
}

function normalizeQuery(query) {
  return String(query ?? '').trim();
}

function getSignal(options) {
  return options ? options.signal : undefined;
}

function getRecallLimit(options) {
  return options ? options.recallLimit : undefined;
}

function isAborted(signal) {
  return Boolean(signal && signal.aborted);
}

function cancelled(started) {
  return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message: '请求已取消' } };
}

function failed(started, message) {
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: { kind: 'api', message: clip(oneLine(message), 240) }
  };
}

async function runSearches(query, limit, ctx) {
  const tasks = SEARCHERS.map(searcher => searchOne(searcher, query, limit, ctx));
  const settled = await Promise.allSettled(tasks);
  const groups = settled.filter(entry => entry.status === 'fulfilled').map(entry => entry.value);
  if (!groups.length) throw settled[0].reason;
  return groups;
}

export const engine = {
  id: 'gateway.search:lintelly-hr-deutschland-2aeef4f3',
  group: 'gateway.search',
  name: 'lintelly-hr-deutschland-2aeef4f3',
  displayName: 'Lintelly HR Deutschland',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['Urlaub im Arbeitsvertrag', 'Mindestlohn']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const signal = getSignal(options);
      if (isAborted(signal)) return cancelled(started);
      try {
        const normalized = normalizeQuery(query);
        if (!normalized) return failed(started, '查询词不能为空');
        const limit = normalizeLimit(getRecallLimit(options));
        const groups = await runSearches(normalized, limit, ctx);
        if (isAborted(signal)) return cancelled(started);
        const results = uniqueResults([].concat(...groups)).slice(0, limit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return failed(started, messageOf(error));
      }
    }
  }
};
