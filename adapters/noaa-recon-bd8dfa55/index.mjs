const ADAPTER_ID = 'noaa-recon-bd8dfa55';
const REF_PREFIX = `${ADAPTER_ID}@`;

const TOOL = Object.freeze({
  listMissions: 'recon_list_missions',
  getMission: 'recon_get_mission',
  getHdob: 'recon_get_hdob',
  getVdm: 'recon_get_vdm',
  getSfmr: 'recon_get_sfmr',
  getFixes: 'recon_get_fixes',
});

const TYPES = new Set(['flight', 'observation', 'message', 'sfmr', 'fix']);

const ID_KEYS = ['mission_id', 'missionId', 'id', 'mission', 'name', 'file', 'filename'];
const STORM_KEYS = ['storm_id', 'stormId', 'storm', 'atcf_id', 'atcfId', 'cyclone_id', 'cyclone'];
const AIRCRAFT_KEYS = ['aircraft', 'plane', 'platform', 'tail_number', 'aircraft_id'];
const TIME_KEYS = ['date', 'time', 'start_time', 'datetime', 'timestamp'];
const TITLE_KEYS = ['title', 'description', 'name'];
const MISSION_KEYS = ['missions', 'results', 'items', 'data', 'files'];
const FIX_KEYS = ['fixes', 'records', 'data', 'items'];

const STORM_RE = /(?:^|[_-])((?:AL|EP|CP|IO|SH|WP)\d{6})(?:[_-]|$)/i;

function objectError(code, message) {
  return Object.assign(new Error(message), { code });
}

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isPlainText(payload) {
  if (!isObject(payload)) return false;
  const keys = Object.keys(payload);
  return keys.length === 1 && keys[0] === '__text';
}

function firstString(obj, keys) {
  if (!obj || typeof obj !== 'object') return '';
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function missionIdOf(row) {
  return firstString(row, ID_KEYS);
}

function stormIdOf(mission, missionId) {
  const found = firstString(mission, STORM_KEYS);
  if (found) return found;
  const match = STORM_RE.exec(String(missionId ?? ''));
  return match ? match[1].toUpperCase() : '';
}

function rowsOf(payload, keys) {
  if (Array.isArray(payload)) return payload.filter(isObject);
  if (!isObject(payload)) return [];
  for (const key of keys) {
    const value = payload[key];
    if (Array.isArray(value)) return value.filter(isObject);
  }
  return [];
}

function withId(mission, fallbackId) {
  return { ...mission, mission_id: missionIdOf(mission) || fallbackId };
}

function matchMission(rows, id) {
  const hit = rows.find((row) => missionIdOf(row) === id);
  return hit ? withId(hit, id) : null;
}

function pickMission(payload, id) {
  if (Array.isArray(payload)) return matchMission(payload, id);
  if (!isObject(payload)) return null;
  const nested = payload.mission;
  if (isObject(nested)) return withId(nested, id);
  const rows = rowsOf(payload, MISSION_KEYS);
  if (rows.length) return matchMission(rows, id);
  return Object.keys(payload).length ? withId(payload, id) : null;
}

function safeDecode(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function isUsableId(id) {
  return typeof id === 'string' && id.length > 0 && id.length <= 256 && !/[\s\u0000-\u001f]/.test(id);
}

function parseAddress(address) {
  if (typeof address !== 'string') return null;
  const body = address.startsWith(REF_PREFIX) ? address.slice(REF_PREFIX.length) : address;
  const eq = body.indexOf('=');
  if (eq <= 0) return null;
  const type = body.slice(0, eq);
  const raw = body.slice(eq + 1);
  if (!TYPES.has(type) || !raw) return null;
  const id = safeDecode(raw);
  if (!isUsableId(id)) return null;
  return { type, id };
}

function extractText(result) {
  if (!result) return '';
  if (typeof result.content === 'string') return result.content;
  if (!Array.isArray(result.content)) return '';
  return result.content
    .filter((part) => part && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function parseJsonOrText(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { __text: text };
  }
}

function decodePayload(result) {
  if (!result) return null;
  if (result.isError) {
    throw new Error(extractText(result).trim().slice(0, 500) || '上游工具返回错误');
  }
  if (result.structuredContent !== undefined) return result.structuredContent;
  return parseJsonOrText(extractText(result).trim());
}

async function callUpstream(ctx, tool, args) {
  const callArgs = { ...args, response_format: 'json' };
  const result = await ctx.mcp.call(tool, callArgs);
  return decodePayload(result);
}

function requireStructured(payload, label) {
  if (payload === null || payload === undefined) {
    throw objectError('OBJECT_NOT_FOUND', `${label} 未找到`);
  }
  if (typeof payload === 'string' || isPlainText(payload)) {
    throw objectError('OBJECT_NOT_FOUND', `${label} 上游未返回可解析的结构化数据`);
  }
  return payload;
}

function normalizeScoped(payload, id, label) {
  const valid = requireStructured(payload, label);
  if (Array.isArray(valid)) return { mission_id: id, records: valid, count: valid.length };
  if (!isObject(valid)) throw objectError('OBJECT_NOT_FOUND', `${label} 未返回可解析数据`);
  return { mission_id: id, ...valid };
}

function normalizeFixes(payload, stormId) {
  const valid = requireStructured(payload, `风暴 ${stormId} 的 ATCF 定位`);
  if (Array.isArray(valid)) return { storm_id: stormId, fixes: valid, count: valid.length };
  if (!isObject(valid)) throw objectError('OBJECT_NOT_FOUND', `风暴 ${stormId} 未返回定位数据`);
  const fixes = rowsOf(valid, FIX_KEYS);
  if (fixes.length) return { storm_id: stormId, ...valid, fixes, count: fixes.length };
  return { storm_id: stormId, ...valid };
}

async function readFlight(id, ctx) {
  const payload = await callUpstream(ctx, TOOL.getMission, { mission_id: id });
  const mission = pickMission(payload, id);
  if (!mission) throw objectError('OBJECT_NOT_FOUND', `未找到侦察飞行任务 ${id}`);
  return mission;
}

async function readScoped(id, ctx, tool, label) {
  const payload = await callUpstream(ctx, tool, { mission_id: id });
  return normalizeScoped(payload, id, label);
}

async function readObservation(id, ctx) {
  return readScoped(id, ctx, TOOL.getHdob, 'HDOB 观测');
}

async function readMessage(id, ctx) {
  return readScoped(id, ctx, TOOL.getVdm, 'Vortex Data Message');
}

async function readSfmr(id, ctx) {
  return readScoped(id, ctx, TOOL.getSfmr, 'SFMR 观测');
}

async function readFix(id, ctx) {
  const payload = await callUpstream(ctx, TOOL.getFixes, { storm_id: id });
  return normalizeFixes(payload, id);
}

const READERS = {
  flight: readFlight,
  observation: readObservation,
  message: readMessage,
  sfmr: readSfmr,
  fix: readFix,
};

function refOf(type, id) {
  return `${REF_PREFIX}${type}=${encodeURIComponent(id)}`;
}

function missionLinks(id) {
  return {
    observation: { ref: refOf('observation', id), text: '该架次的 HDOB 飞行层观测' },
    message: { ref: refOf('message', id), text: '该架次的 Vortex Data Message' },
    sfmr: { ref: refOf('sfmr', id), text: '该架次的 SFMR 海面风观测' },
  };
}

function flightLinks(mission, id) {
  const links = missionLinks(id);
  const storm = stormIdOf(mission, id);
  if (storm) links.fix = { ref: refOf('fix', storm), text: '该风暴的 ATCF 定位集合' };
  return links;
}

function linksFor(type, data, id) {
  if (type === 'flight') return flightLinks(data, id);
  if (type === 'fix') return null;
  return { flight: { ref: refOf('flight', id), text: '所属侦察飞行任务' } };
}

export async function resolve(address, _options, ctx) {
  const parsed = parseAddress(address);
  if (!parsed) throw objectError('OBJECT_INVALID_REF', `非法对象地址: ${String(address)}`);
  const reader = READERS[parsed.type];
  const data = await reader(parsed.id, ctx);
  const links = linksFor(parsed.type, data, parsed.id);
  if (!links) return { type: parsed.type, data };
  return { type: parsed.type, data, links };
}

function tokensOf(query) {
  return String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
}

function rowMatches(row, tokens) {
  if (!tokens.length) return true;
  const hay = JSON.stringify(row).toLowerCase();
  return tokens.every((token) => hay.includes(token));
}

function recallLimit(options) {
  const value = options ? options.recallLimit : undefined;
  if (Number.isFinite(value) && value > 0) return Math.floor(value);
  return 20;
}

function errorMessage(err) {
  return String((err && err.message) || '上游读取失败').slice(0, 500);
}

function missionLine(row) {
  const id = missionIdOf(row);
  const storm = stormIdOf(row, id);
  const aircraft = firstString(row, AIRCRAFT_KEYS);
  const time = firstString(row, TIME_KEYS);
  const title = firstString(row, TITLE_KEYS);
  return [id, storm && `风暴 ${storm}`, aircraft && `飞机 ${aircraft}`, time && `时间 ${time}`, title]
    .filter(Boolean)
    .join(' | ')
    .replace(/\s+/g, ' ')
    .slice(0, 500);
}

function toCandidate(row) {
  const id = missionIdOf(row);
  if (!id) return null;
  return { ref: refOf('flight', id), text: missionLine(row) };
}

function renderCandidates(rows, tokens, limit) {
  const out = [];
  for (const row of rows) {
    if (!rowMatches(row, tokens)) continue;
    const candidate = toCandidate(row);
    if (candidate) out.push(candidate);
    if (out.length >= limit) break;
  }
  return out;
}

export const engine = {
  id: 'gateway.search:noaa-recon-bd8dfa55',
  group: 'gateway.search',
  name: 'noaa-recon-bd8dfa55',
  displayName: 'NOAA 飓风侦察飞行任务',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['AL092024', 'Helene 2024 recon', 'N42RF'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const payload = await callUpstream(ctx, TOOL.listMissions, {});
        const required = requireStructured(payload, '侦察飞行任务列表');
        const rows = rowsOf(required, MISSION_KEYS);
        const results = renderCandidates(rows, tokensOf(query), recallLimit(options));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: errorMessage(err) },
        };
      }
    },
  },
};
