const ADAPTER_ID = 'fitztoppicks-apis-calendars-recipes-231b9ce3';
const ENGINE_NAME = 'fitztoppicks';
const DEFAULT_RECALL = 8;
const MAX_QUERY_LENGTH = 100;

const ID_KEYS = ['geonameId', 'geonameid', 'placeId', 'place_id', 'id'];
const NAME_KEYS = ['name', 'toponymName', 'placeName', 'cityName', 'asciiName', 'title'];
const ADMIN_KEYS = ['admin1Name', 'adminName1', 'regionName', 'region', 'state', 'admin1'];
const COUNTRY_KEYS = ['countryName', 'country', 'countryCode', 'country_code', 'countryIso'];

const NOT_FOUND_RE = /not\s*found|no\s+such|does\s+not\s+exist|unknown|invalid.*(?:id|geoname)/i;
const INVALID_INPUT_RE = /invalid|unrecognized|not\s+a\s+valid|could\s+not|cannot\s+parse|bad\s+(?:input|coordinate)/i;
const RATE_LIMIT_RE = /allowance|quota|rate\s*limit|too\s+many/i;

function codedError(message, code) {
  return Object.assign(new Error(message), { code });
}

function textOf(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const item = content.find(part => part && part.type === 'text' && typeof part.text === 'string');
  return item ? item.text.trim() : '';
}

function upstreamMessage(result) {
  const text = textOf(result);
  return text ? text.split(/\r?\n/)[0].slice(0, 500) : '上游 MCP 调用失败';
}

function upstreamError(message, codes) {
  if (codes?.notFound && NOT_FOUND_RE.test(message)) {
    return codedError(message, 'OBJECT_NOT_FOUND');
  }
  if (codes?.invalid && INVALID_INPUT_RE.test(message)) {
    return codedError(message, codes.invalid);
  }
  if (RATE_LIMIT_RE.test(message)) {
    return codedError(message, 'UPSTREAM_RATE_LIMITED');
  }
  return codedError(message, 'UPSTREAM_ERROR');
}

function parseJsonResult(result, codes = {}) {
  if (result?.isError) throw upstreamError(upstreamMessage(result), codes);
  const text = textOf(result);
  if (!text) throw codedError('上游返回为空', 'UPSTREAM_INVALID_RESPONSE');
  try {
    return JSON.parse(text);
  } catch {
    throw codedError('上游返回不是合法 JSON', 'UPSTREAM_INVALID_RESPONSE');
  }
}

function decodeAddressPart(address, type) {
  const prefix = `${type}=`;
  if (typeof address !== 'string' || !address.startsWith(prefix)) {
    throw codedError('未知地址', 'OBJECT_INVALID_REF');
  }
  const raw = address.slice(prefix.length);
  if (!raw) throw codedError('地址为空', 'OBJECT_INVALID_REF');
  try {
    return decodeURIComponent(raw);
  } catch {
    throw codedError('地址编码无效', 'OBJECT_INVALID_REF');
  }
}

function recipeLines(address) {
  const text = decodeAddressPart(address, 'recipe');
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (!lines.length || lines.length > 100 || lines.some(line => line.length > 300)) {
    throw codedError('食谱地址需包含 1-100 条、每条不超过 300 字符的食材行', 'OBJECT_INVALID_REF');
  }
  return lines;
}

async function resolveRecipe(address, ctx) {
  const lines = recipeLines(address);
  const args = lines.length === 1 ? { line: lines[0] } : { lines };
  const result = await ctx.mcp.call('parse_ingredients', args);
  const data = parseJsonResult(result, { invalid: 'OBJECT_INVALID_REF' });
  return { type: 'recipe', data };
}

function geonameIdOf(address) {
  const text = decodeAddressPart(address, 'place');
  if (!/^[1-9]\d{0,15}$/.test(text)) {
    throw codedError('place 地址必须是正整数 GeoNames ID', 'OBJECT_INVALID_REF');
  }
  return Number(text);
}

async function resolvePlace(address, ctx) {
  const geonameId = geonameIdOf(address);
  const result = await ctx.mcp.call('place_details', { geonameId });
  return { type: 'place', data: parseJsonResult(result, { notFound: true }) };
}

function locationInputOf(address) {
  const text = decodeAddressPart(address, 'location').trim();
  if (!text || text.length > 200) {
    throw codedError('location 地址需为 1-200 字符的坐标文本', 'OBJECT_INVALID_REF');
  }
  return text;
}

async function resolveLocation(address, ctx) {
  const input = locationInputOf(address);
  const result = await ctx.mcp.call('convert_coordinates', { input });
  const data = parseJsonResult(result, { invalid: 'OBJECT_INVALID_REF' });
  return { type: 'location', data };
}

export async function resolve(address, _context, ctx) {
  if (typeof address !== 'string') throw codedError('地址必须是字符串', 'OBJECT_INVALID_REF');
  if (address.startsWith('recipe=')) return resolveRecipe(address, ctx);
  if (address.startsWith('place=')) return resolvePlace(address, ctx);
  if (address.startsWith('location=')) return resolveLocation(address, ctx);
  throw codedError('未知地址类型', 'OBJECT_INVALID_REF');
}

function placeId(value) {
  for (const key of ID_KEYS) {
    const raw = value?.[key];
    if (typeof raw === 'number' && Number.isInteger(raw) && raw > 0) return raw;
    if (typeof raw === 'string' && /^[1-9]\d*$/.test(raw)) return Number(raw);
  }
  return null;
}

function placeName(value) {
  for (const key of NAME_KEYS) {
    const raw = value?.[key];
    if (typeof raw === 'string' && raw.trim()) return raw.trim();
  }
  return '';
}

function labelOf(value) {
  if (typeof value === 'string') return value.trim();
  if (value && typeof value === 'object') {
    const label = value.name ?? value.title;
    return typeof label === 'string' ? label.trim() : '';
  }
  return '';
}

function firstLabel(value, keys) {
  for (const key of keys) {
    const label = labelOf(value?.[key]);
    if (label) return label;
  }
  return '';
}

function populationOf(value) {
  const raw = value?.population ?? value?.pop;
  const n = typeof raw === 'number' ? raw : Number(String(raw ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

function isPlaceLike(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) && placeId(value) && placeName(value));
}

function findPlaceArray(body) {
  const candidates = [
    body,
    body?.results, body?.places, body?.cities, body?.items, body?.data,
    body?.data?.results, body?.data?.places, body?.data?.items,
    body?.results?.items, body?.places?.items,
  ];
  for (const value of candidates) {
    if (Array.isArray(value) && value.some(isPlaceLike)) return value;
  }
  return [];
}

function toSearchResult(value) {
  const id = placeId(value);
  const name = placeName(value);
  if (id === null || !name) return null;
  const region = [firstLabel(value, ADMIN_KEYS), firstLabel(value, COUNTRY_KEYS)].filter(Boolean).join(', ');
  const label = region ? `${name}, ${region}` : name;
  const population = populationOf(value);
  const text = population === null ? label : `${label}（人口 ${population}）`;
  return { ref: `${ADAPTER_ID}@place=${id}`, text };
}

function normalizePlaces(places) {
  const seen = new Set();
  const results = [];
  for (const place of places) {
    const item = toSearchResult(place);
    if (!item || seen.has(item.ref)) continue;
    seen.add(item.ref);
    results.push(item);
  }
  return results;
}

async function runSearch(query, options, ctx) {
  const q = String(query ?? '').trim();
  if (!q || q.length > MAX_QUERY_LENGTH) {
    throw codedError('查询需为 1-100 个字符', 'SEARCH_INVALID_QUERY');
  }
  const asked = Number(options?.recallLimit);
  const limit = Number.isFinite(asked) && asked > 0 ? Math.min(50, Math.floor(asked)) : DEFAULT_RECALL;
  const result = await ctx.mcp.call('find_city', { q, limit });
  const body = parseJsonResult(result);
  return normalizePlaces(findPlaceArray(body)).slice(0, limit);
}

export const engine = {
  id: `gateway.search:${ENGINE_NAME}`,
  group: 'gateway.search',
  name: ENGINE_NAME,
  displayName: 'FitzTopPicks 世界地点',
  capabilities: () => [{ category: 'general', requiresQuery: true, examples: ['Paris', 'Springfield', 'Shanghai'] }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const results = await runSearch(query, options, ctx);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: String(error?.message || error) },
        };
      }
    },
  },
};
