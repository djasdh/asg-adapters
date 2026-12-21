const ADAPTER_ID = 'eurocompute-index-a23295cd';

const SOURCES = {
  stock: 'eci_rank_eu_gpu_clouds',
  carbon: 'eci_get_eu_grid_carbon_and_power',
  api: 'eci_get_eu_inference_benchmarks',
  model: 'eci_get_eu_2030_ai_forecasts',
};

const ID_KEYS = [
  'slug',
  'provider_slug',
  'provider_id',
  'zone_id',
  'zone',
  'code',
  'country_code',
  'region',
  'provider',
  'name',
  'model_id',
  'model',
  'id',
];

const DATASET_LABELS = {
  api: '欧洲主权 LLM 推理 API 基准与价格数据',
  model: '欧盟 AI 基础设施 2030 预测模型数据',
};

function codedError(message, code) {
  return Object.assign(new Error(message), { code });
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function collectArrays(value, out = []) {
  if (Array.isArray(value)) {
    if (value.some(isRecord)) out.push(value);
    for (const item of value) collectArrays(item, out);
  } else if (isRecord(value)) {
    for (const item of Object.values(value)) collectArrays(item, out);
  }
  return out;
}

function largestRows(payload) {
  const arrays = collectArrays(payload).filter((items) => items.length > 0);
  arrays.sort((a, b) => b.length - a.length);
  return arrays[0] ?? [];
}

function contentText(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  return blocks
    .map((block) => block?.text)
    .filter(Boolean)
    .join('\n');
}

function parsePayload(result) {
  if (result?.isError) throw new Error(contentText(result) || '上游 MCP 工具返回错误');
  if (result?.structuredContent !== undefined) return result.structuredContent;
  const text = contentText(result);
  if (!text) throw new Error('上游 MCP 工具未返回 JSON 内容');
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  return JSON.parse(cleaned);
}

async function callSource(type, ctx) {
  const source = SOURCES[type];
  if (!source) throw codedError('未知对象类型', 'OBJECT_INVALID_TYPE');
  const result = await ctx.mcp.call(source, {});
  return parsePayload(result);
}

function slugify(value) {
  const text = String(value ?? '');
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function stringValues(row, keys) {
  const values = [];
  for (const key of keys) {
    const value = row?.[key];
    if (typeof value === 'string') values.push(value);
    if (typeof value === 'number') values.push(String(value));
  }
  return values;
}

function rowKeys(row) {
  return stringValues(row, ID_KEYS).map(slugify).filter(Boolean);
}

function findRow(rows, id) {
  const target = slugify(id);
  if (!target) return null;
  return rows.find((row) => rowKeys(row).includes(target)) ?? null;
}

function isDatasetRef(id) {
  return slugify(id) === 'eu';
}

function decodeId(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function oneLine(value, limit = 320) {
  const raw = typeof value === 'string' ? value : JSON.stringify(value);
  const text = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (text.length <= limit) return text;
  return `${text.slice(0, limit - 1)}…`;
}

function addRows(out, type, rows) {
  for (const row of rows) {
    const key = rowKeys(row)[0];
    if (!key) continue;
    const raw = JSON.stringify(row);
    out.push({
      ref: `${ADAPTER_ID}@${type}=${encodeURIComponent(key)}`,
      raw,
      text: oneLine(raw, 360),
    });
  }
}

function datasetCandidate(type, label, payload) {
  const raw = JSON.stringify(payload);
  return {
    ref: `${ADAPTER_ID}@${type}=eu`,
    raw,
    text: `${label}：${oneLine(raw, 420)}`,
  };
}

async function searchCandidates(ctx) {
  const [stock, carbon, api, model] = await Promise.all([
    callSource('stock', ctx),
    callSource('carbon', ctx),
    callSource('api', ctx),
    callSource('model', ctx),
  ]);
  const candidates = [];
  addRows(candidates, 'stock', largestRows(stock));
  addRows(candidates, 'carbon', largestRows(carbon));
  candidates.push(datasetCandidate('api', DATASET_LABELS.api, api));
  candidates.push(datasetCandidate('model', DATASET_LABELS.model, model));
  return candidates;
}

async function search(query, options, ctx) {
  const started = Date.now();
  const elapsed = () => Date.now() - started;
  try {
    const q = String(query ?? '').trim().toLowerCase();
    if (!q) {
      return {
        ok: false,
        latencyMs: elapsed(),
        error: { kind: 'invalid_query', message: '查询不能为空' },
      };
    }
    const terms = q.split(/\s+/);
    const candidates = await searchCandidates(ctx);
    const hits = candidates.filter((item) =>
      terms.every((term) => item.raw.toLowerCase().includes(term)),
    );
    const requested = Number(options?.recallLimit);
    const limit = Math.max(1, Math.min(50, Number.isFinite(requested) ? requested : 10));
    const results = hits.slice(0, limit).map((item) => ({
      ref: item.ref,
      text: item.text,
    }));
    return { ok: true, latencyMs: elapsed(), results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: elapsed(),
      error: {
        kind: 'api',
        message: error instanceof Error ? error.message : String(error),
      },
    };
  }
}

export async function resolve(address, options, ctx) {
  const match = /^(?:[^@]+@)?(stock|carbon|api|model)=([^@]+)$/.exec(String(address));
  if (!match) throw codedError('地址格式无效', 'OBJECT_INVALID_REF');
  const type = match[1];
  const id = decodeId(match[2]);
  if (isDatasetRef(id)) {
    return { type, data: await callSource(type, ctx) };
  }
  if (type === 'api' || type === 'model') {
    throw codedError('该对象当前仅支持数据集地址 <type>=eu', 'OBJECT_NOT_FOUND');
  }
  const payload = await callSource(type, ctx);
  const row = findRow(largestRows(payload), id);
  if (!row) throw codedError('未找到对应对象', 'OBJECT_NOT_FOUND');
  return { type, data: row };
}

export const engine = {
  id: 'gateway.search:eurocompute-index-a23295cd',
  group: 'gateway.search',
  name: 'eurocompute-index-a23295cd',
  displayName: 'EuroCompute Index',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['UpCloud H100 pricing', 'Germany grid carbon', 'Mistral inference benchmark'],
    },
  ],
  runtime: { kind: 'search', search },
};
