const ADAPTER = 'inaturalist-1bf004be';
const SRC_OBSERVATIONS = 'inat_search_observations';
const SRC_TAXA = 'inat_search_taxa';
const SRC_TOP_SPECIES = 'inat_top_species';
const LIST_KEYS = ['results', 'taxa', 'observations', 'species', 'data'];
const OBS_KEYS = new Set(['taxon_name', 'place', 'year', 'threatened', 'quality_grade', 'per_page']);

function invalidRef(message = '无效的 iNaturalist 引用') {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function notFound(message = '未找到对应对象') {
  return Object.assign(new Error(message), { code: 'OBJECT_NOT_FOUND' });
}

function responseText(r) {
  if (!Array.isArray(r.content)) return '';
  return r.content.map((c) => (c && c.text ? c.text : '')).join('');
}

async function callTool(ctx, source, args) {
  const r = await ctx.mcp.call(source, args);
  if (!r) throw new Error('上游无响应');
  if (r.isError) throw new Error(`上游工具调用失败：${responseText(r)}`);
  if (r.structuredContent != null) return r.structuredContent;
  const text = responseText(r);
  if (!text) throw new Error('上游响应为空');
  return JSON.parse(text);
}

function extractList(data) {
  if (Array.isArray(data)) return data;
  if (data && typeof data === 'object') {
    for (const key of LIST_KEYS) {
      if (Array.isArray(data[key])) return data[key];
    }
  }
  throw new Error('上游响应缺少列表数据');
}

function norm(value) {
  return String(value || '').toLowerCase().replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
}

function matchesTaxon(t, q) {
  if (!t) return false;
  return norm(t.name) === q || norm(t.preferred_common_name) === q;
}

function pickTaxon(list, query) {
  const q = norm(query);
  const exact = list.find((t) => matchesTaxon(t, q));
  if (exact) return exact;
  return list.find((t) => t && t.name) || null;
}

function decodeName(raw) {
  let decoded;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    throw invalidRef('引用编码无效');
  }
  const name = decoded.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  if (!name) throw invalidRef('名称不能为空');
  return name;
}

function speciesRef(name) {
  return 'species=' + encodeURIComponent(String(name).replace(/\s+/g, '_'));
}

function parseBool(key, value) {
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw invalidRef(`${key} 仅支持 true 或 false`);
}

function parsePosInt(key, value) {
  if (!/^\d+$/.test(value) || Number(value) <= 0) throw invalidRef(`${key} 需为正整数`);
  return Number(value);
}

function normalizeObsValue(key, value) {
  if (key === 'threatened') return parseBool(key, value);
  if (key === 'year' || key === 'per_page') return parsePosInt(key, value);
  if (key === 'taxon_name' || key === 'place') return value.replace(/_/g, ' ').trim();
  return value;
}

function parseObservation(raw) {
  if (!raw) throw invalidRef('观测查询串不能为空');
  const params = new URLSearchParams(raw);
  const args = {};
  for (const [key, value] of params) {
    if (!OBS_KEYS.has(key)) throw invalidRef(`不支持的观测检索参数：${key}`);
    if (!value.trim()) throw invalidRef(`参数 ${key} 不能为空`);
    args[key] = normalizeObsValue(key, value);
  }
  if (Object.keys(args).length === 0) throw invalidRef('至少需要一个观测检索参数');
  return args;
}

async function resolveSpecies(raw, ctx) {
  if (!raw) throw invalidRef('物种名称不能为空');
  const query = decodeName(raw);
  const data = await callTool(ctx, SRC_TAXA, { query, per_page: 10 });
  const list = extractList(data);
  const target = pickTaxon(list, query);
  if (!target) throw notFound(`未找到物种：${query}`);
  const name = String(target.name || query);
  const obsRef = `${ADAPTER}@observation=taxon_name=${encodeURIComponent(name)}&quality_grade=research`;
  return {
    type: 'species',
    data: target,
    links: { observations: { ref: obsRef, text: `${name} 的研究级观测` } }
  };
}

async function resolveObservation(raw, ctx) {
  const args = parseObservation(raw);
  const data = await callTool(ctx, SRC_OBSERVATIONS, args);
  extractList(data);
  return { type: 'observation', data };
}

async function resolvePlace(raw, ctx) {
  if (!raw) throw invalidRef('地点名不能为空');
  const place = decodeName(raw);
  const data = await callTool(ctx, SRC_TOP_SPECIES, { place });
  extractList(data);
  return { type: 'place', data };
}

export async function resolve(address, options, ctx) {
  if (typeof address !== 'string') throw invalidRef();
  if (address.startsWith('species=')) return resolveSpecies(address.slice('species='.length), ctx);
  if (address.startsWith('observation=')) return resolveObservation(address.slice('observation='.length), ctx);
  if (address.startsWith('place=')) return resolvePlace(address.slice('place='.length), ctx);
  throw invalidRef();
}

function pageSize(limit) {
  const n = Number(limit);
  if (!Number.isFinite(n) || n <= 0) return 10;
  return Math.min(Math.floor(n), 30);
}

function singleLine(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function taxonToResult(t) {
  const sci = singleLine(t.name);
  const common = singleLine(t.preferred_common_name);
  const rank = singleLine(t.rank);
  const parts = [
    sci,
    common && `（${common}）`,
    rank && `[${rank}]`,
    t.observations_count != null && `观测 ${t.observations_count} 条`,
    t.id != null && `taxon ${t.id}`
  ].filter(Boolean);
  return { ref: `${ADAPTER}@${speciesRef(sci)}`, text: parts.join(' ') };
}

export const engine = {
  id: 'gateway.search:' + ADAPTER,
  group: 'gateway.search',
  name: ADAPTER,
  displayName: 'iNaturalist 物种',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Pandion haliaetus', 'Osprey', 'Quercus']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const perPage = pageSize(options && options.recallLimit);
        const data = await callTool(ctx, SRC_TAXA, { query, per_page: perPage });
        const list = extractList(data);
        const results = list.filter((t) => t && t.name).map(taxonToResult);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: String((err && err.message) || err) }
        };
      }
    }
  }
};
