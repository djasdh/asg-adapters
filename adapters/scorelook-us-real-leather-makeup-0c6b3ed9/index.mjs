const ADAPTER_ID = 'scorelook-us-real-leather-makeup-0c6b3ed9';

const STATES = Object.freeze({
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California',
  CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', FL: 'Florida', GA: 'Georgia',
  HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa',
  KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland',
  MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri',
  MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey',
  NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio',
  OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina',
  SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont',
  VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming'
});

const STATE_KEYS = ['states', 'climate', 'stateData', 'data', 'result', 'items', 'results'];
const PRICE_KEYS = ['markdowns', 'priceDrops', 'price_drops', 'drops', 'rankings', 'products', 'entries', 'items', 'results', 'data'];

function fail(code, message) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function makeRef(type, value) {
  return `${ADAPTER_ID}@${type}=${value}`;
}

function hasObjects(value) {
  return Array.isArray(value) && value.some((item) => item !== null && typeof item === 'object');
}

function findList(node, preferred) {
  if (hasObjects(node)) return node;
  if (!node || typeof node !== 'object') return null;
  for (const key of preferred) {
    const found = findList(node[key], preferred);
    if (found) return found;
  }
  return null;
}

function unwrapError(data) {
  if (data && typeof data === 'object' && !Array.isArray(data) && data.error) {
    const message = typeof data.error === 'string' ? data.error : JSON.stringify(data.error);
    throw fail('UPSTREAM_ERROR', `上游返回错误: ${message}`);
  }
  return data;
}

function parsePayload(result) {
  if (result && result.structuredContent != null) return unwrapError(result.structuredContent);
  const blocks = Array.isArray(result?.content) ? result.content : [];
  const block = blocks.find((item) => item?.type === 'text' && typeof item.text === 'string');
  if (!block) throw fail('UPSTREAM_ERROR', '上游未返回可解析内容');
  let data;
  try {
    data = JSON.parse(block.text);
  } catch {
    throw fail('UPSTREAM_ERROR', '上游返回了非 JSON 内容');
  }
  return unwrapError(data);
}

function errorText(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  const text = blocks.find((item) => item?.type === 'text')?.text;
  if (typeof text === 'string' && text.trim()) return text.replace(/\s+/g, ' ').trim().slice(0, 300);
  return '未知错误';
}

async function callTool(ctx, tool, args, signal) {
  const result = await ctx.mcp.call(tool, args, { signal });
  if (result?.isError) throw fail('UPSTREAM_ERROR', `上游 ${tool} 调用失败: ${errorText(result)}`);
  return parsePayload(result);
}

function codeFromRaw(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const upper = trimmed.toUpperCase();
  if (STATES[upper]) return upper;
  const lower = trimmed.toLowerCase();
  const hit = Object.entries(STATES).find(([, name]) => name.toLowerCase() === lower);
  if (hit) return hit[0];
  return null;
}

function stateCodeOf(value) {
  if (!value || typeof value !== 'object') return null;
  const raw = value.stateCode ?? value.state_code ?? value.code ?? value.abbr ?? value.abbreviation ?? value.state;
  const byRaw = codeFromRaw(raw);
  if (byRaw) return byRaw;
  return codeFromRaw(value.stateName ?? value.name);
}

function stateFromMap(states, code) {
  if (!states || Array.isArray(states) || typeof states !== 'object') return null;
  return states[code] ?? states[code.toLowerCase()] ?? null;
}

function locateInArray(node, code) {
  const direct = node.find((item) => stateCodeOf(item) === code);
  if (direct) return direct;
  for (const item of node) {
    const nested = locateState(item, code);
    if (nested) return nested;
  }
  return null;
}

function locateChild(node, code) {
  for (const key of STATE_KEYS) {
    const child = node[key];
    if (!child || typeof child !== 'object') continue;
    const found = locateState(child, code);
    if (found) return found;
  }
  return null;
}

function locateState(node, code) {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) return locateInArray(node, code);
  if (stateCodeOf(node) === code) return node;
  const fromMap = stateFromMap(node.states, code);
  if (fromMap) return fromMap;
  return locateChild(node, code);
}

async function fetchClimate(ctx, code, signal) {
  const payload = await callTool(ctx, 'get_us_state_leather_climate', { state: code }, signal);
  const entry = locateState(payload, code);
  if (entry) return entry;
  if (payload && typeof payload === 'object' && !findList(payload, STATE_KEYS)) return payload;
  throw fail('OBJECT_NOT_FOUND', `未找到州 ${code} 的气候数据`);
}

async function fetchPriceList(ctx, signal) {
  const payload = await callTool(ctx, 'get_us_leather_price_drops', {}, signal);
  const list = findList(payload, PRICE_KEYS);
  if (!list) throw fail('UPSTREAM_SHAPE_ERROR', '上游未返回降价条目列表');
  return list;
}

async function resolveClimate(code, ctx, signal) {
  if (!STATES[code]) throw fail('OBJECT_INVALID_REF', '未知的州代码');
  const data = await fetchClimate(ctx, code, signal);
  return { type: 'climate', data };
}

async function resolvePrice(rawIndex, ctx, signal) {
  const index = Number(rawIndex);
  const list = await fetchPriceList(ctx, signal);
  if (!Number.isSafeInteger(index) || index < 0 || index >= list.length) {
    throw fail('OBJECT_NOT_FOUND', `未找到索引 ${rawIndex} 的降价条目`);
  }
  return { type: 'price', data: list[index] };
}

export async function resolve(address, { signal } = {}, ctx) {
  const climate = /^climate=([A-Za-z]{2})$/.exec(address);
  if (climate) return resolveClimate(climate[1].toUpperCase(), ctx, signal);
  const price = /^price=(\d+)$/.exec(address);
  if (price) return resolvePrice(price[1], ctx, signal);
  throw fail('OBJECT_INVALID_REF', '未知地址');
}

function compact(value) {
  let text;
  try {
    text = typeof value === 'string' ? value : JSON.stringify(value);
  } catch {
    text = String(value);
  }
  if (!text) return '';
  return text.replace(/\s+/g, ' ').trim().slice(0, 600);
}

function containsName(text, name) {
  return new RegExp(`(^|[^a-z])${name}($|[^a-z])`).test(text);
}

function stateFromText(text) {
  const raw = String(text ?? '');
  const lower = raw.toLowerCase();
  const entries = Object.entries(STATES).sort((a, b) => b[1].length - a[1].length);
  const named = entries.find(([, name]) => containsName(lower, name.toLowerCase()));
  if (named) return named[0];
  const codes = raw.match(/\b[A-Z]{2}\b/g) ?? [];
  const coded = codes.find((code) => STATES[code]);
  if (coded) return coded;
  const whole = raw.trim().toUpperCase();
  if (STATES[whole]) return whole;
  return null;
}

function queryTokens(query, code) {
  const stop = new Set();
  if (code) {
    stop.add(code.toLowerCase());
    for (const part of STATES[code].toLowerCase().split(/\s+/)) stop.add(part);
  }
  const words = String(query ?? '').toLowerCase().match(/[a-z0-9]+/g) ?? [];
  return words.filter((word) => word.length > 1 && !stop.has(word));
}

function scoreItem(item, tokens) {
  const text = JSON.stringify(item).toLowerCase();
  return tokens.reduce((score, token) => score + (text.includes(token) ? 1 : 0), 0);
}

function rankPrice(list, tokens) {
  if (tokens.length === 0) return list.map((item, index) => ({ item, index }));
  const scored = [];
  for (let index = 0; index < list.length; index += 1) {
    const score = scoreItem(list[index], tokens);
    if (score > 0) scored.push({ item: list[index], index, score });
  }
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored;
}

function normalizeLimit(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 5;
  return Math.min(20, Math.max(1, Math.trunc(n)));
}

async function loadClimateHit(code, ctx, signal) {
  if (!code) return { hit: null, error: null };
  try {
    const data = await fetchClimate(ctx, code, signal);
    return {
      hit: {
        ref: makeRef('climate', code),
        text: `${STATES[code]}（${code}）气候与服装税：${compact(data)}`
      },
      error: null
    };
  } catch (error) {
    return { hit: null, error };
  }
}

async function loadPriceHits(tokens, skip, ctx, limit, signal) {
  if (skip) return { hits: [], error: null };
  try {
    const list = await fetchPriceList(ctx, signal);
    const ranked = rankPrice(list, tokens);
    const hits = ranked.slice(0, limit).map((entry) => ({
      ref: makeRef('price', entry.index),
      text: `真皮价格条目 #${entry.index}：${compact(entry.item)}`
    }));
    return { hits, error: null };
  } catch (error) {
    return { hits: [], error };
  }
}

function mergeResults(climateHit, priceHits, limit) {
  const results = [];
  if (climateHit) results.push(climateHit);
  for (const hit of priceHits) {
    if (results.length >= limit) break;
    results.push(hit);
  }
  return results;
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: 'scorelook',
  displayName: 'ScoreLook 气候与真皮价格',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['California 真皮穿着气候与服装税', 'leather jacket price drop']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const text = String(query ?? '').trim();
      if (!text) {
        return { ok: false, latencyMs: 0, error: { kind: 'input', message: '查询不能为空' } };
      }
      const limit = normalizeLimit(options?.recallLimit);
      const code = stateFromText(text);
      const tokens = queryTokens(text, code);
      const climate = await loadClimateHit(code, ctx, options?.signal);
      const skipPrice = Boolean(code) && tokens.length === 0;
      const price = await loadPriceHits(tokens, skipPrice, ctx, limit, options?.signal);
      const results = mergeResults(climate.hit, price.hits, limit);
      const error = climate.error ?? price.error;
      if (!results.length && error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error.message || '上游查询失败' }
        };
      }
      return { ok: true, latencyMs: Date.now() - started, results: results.slice(0, limit) };
    }
  }
};
