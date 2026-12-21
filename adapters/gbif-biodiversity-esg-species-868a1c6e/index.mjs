const ADAPTER_ID = 'gbif-biodiversity-esg-species-868a1c6e';
const TOOLS = {
  species: 'gbif_species_get',
  dataset: 'gbif_dataset_get',
  search: 'gbif_species_search'
};

const SPECIES_KEY_FIELDS = ['key', 'usageKey', 'taxonKey', 'speciesKey', 'id'];
const LIST_FIELDS = ['results', 'species', 'items', 'records', 'data'];

function coded(code, message) {
  return Object.assign(new Error(message), { code });
}

function errorText(error) {
  if (typeof error?.message === 'string') return error.message;
  return String(error);
}

function textChunk(item) {
  return typeof item?.text === 'string' ? item.text : '';
}

function textOf(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content.map(textChunk).filter(Boolean).join('\n');
}

function parseText(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function readResult(result) {
  if (result?.isError) {
    throw new Error(textOf(result) || '上游工具返回错误');
  }
  const structured = result?.structuredContent;
  if (structured != null) return structured;
  const parsed = parseText(textOf(result));
  if (parsed == null) throw new Error('上游返回为空');
  return parsed;
}

async function callOne(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    throw new Error(errorText(error));
  }
  return readResult(result);
}

async function firstOk(ctx, attempts) {
  let firstError;
  for (const [tool, args] of attempts) {
    try {
      return await callOne(ctx, tool, args);
    } catch (error) {
      if (!firstError) firstError = error;
    }
  }
  throw firstError || new Error('没有可用的上游调用');
}

function errorCode(message) {
  if (/auth|unauthor|forbidden|401|403|token|api[ _-]?key/i.test(message)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/not[ _-]?found|no such|404|未找到|不存在/i.test(message)) {
    return 'OBJECT_NOT_FOUND';
  }
  return 'OBJECT_UPSTREAM';
}

function classifyError(error, label) {
  const message = errorText(error);
  return coded(errorCode(message), `${label}失败：${message}`);
}

async function objectFetch(ctx, attempts, label) {
  try {
    return await firstOk(ctx, attempts);
  } catch (error) {
    throw classifyError(error, label);
  }
}

function unwrap(data, keys) {
  for (const key of keys) {
    const value = data?.[key];
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  }
  return data;
}

function looksLikeSpecies(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return ['key', 'scientificName', 'canonicalName', 'scientific_name', 'taxonKey']
    .some((field) => value[field] != null);
}

function looksLikeDataset(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return ['key', 'title', 'doi', 'uuid', 'datasetKey']
    .some((field) => value[field] != null);
}

function speciesAttempts(id) {
  const numericKey = Number(id);
  return [
    [TOOLS.species, { speciesKey: numericKey }],
    [TOOLS.species, { key: numericKey }],
    [TOOLS.species, { taxonKey: numericKey }],
    [TOOLS.species, { species_key: numericKey }]
  ];
}

function datasetAttempts(id) {
  return [
    [TOOLS.dataset, { datasetKey: id }],
    [TOOLS.dataset, { key: id }],
    [TOOLS.dataset, { dataset_key: id }],
    [TOOLS.dataset, { uuid: id }]
  ];
}

async function resolveSpecies(raw, ctx) {
  if (!/^\d+$/.test(raw)) {
    throw coded('OBJECT_INVALID_REF', '物种地址应为 GBIF 数字物种键');
  }
  const payload = await objectFetch(ctx, speciesAttempts(raw), '读取物种');
  const data = unwrap(payload, ['species', 'result', 'data']);
  if (!looksLikeSpecies(data)) {
    throw coded('OBJECT_NOT_FOUND', '未找到该物种');
  }
  return { type: 'species', data };
}

async function resolveDataset(raw, ctx) {
  if (!/^[0-9a-fA-F-]{8,64}$/.test(raw)) {
    throw coded('OBJECT_INVALID_REF', '数据集地址应为 GBIF 数据集 UUID');
  }
  const payload = await objectFetch(ctx, datasetAttempts(raw), '读取数据集');
  const data = unwrap(payload, ['dataset', 'result', 'data']);
  if (!looksLikeDataset(data)) {
    throw coded('OBJECT_NOT_FOUND', '未找到该数据集');
  }
  return { type: 'dataset', data };
}

export async function resolve(address, options, ctx) {
  const match = /^(species|dataset)=(.+)$/.exec(String(address));
  if (!match) throw coded('OBJECT_INVALID_REF', '无法识别的地址格式');
  if (options?.signal?.aborted) throw coded('OBJECT_ABORTED', '请求已取消');
  if (match[1] === 'species') return resolveSpecies(match[2], ctx);
  return resolveDataset(match[2], ctx);
}

function asSpeciesKey(value) {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) {
    return String(value);
  }
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    return value.trim();
  }
  return null;
}

function pickKey(item) {
  for (const field of SPECIES_KEY_FIELDS) {
    const key = asSpeciesKey(item?.[field]);
    if (key) return key;
  }
  return null;
}

function scalarText(value) {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number') return String(value);
  return '';
}

function firstText(obj, fields) {
  for (const field of fields) {
    const text = scalarText(obj?.[field]);
    if (text) return text;
  }
  return '';
}

function cleanPart(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function joinParts(parts) {
  return parts
    .map(cleanPart)
    .filter(Boolean)
    .join(' · ')
    .replace(/\s+/g, ' ');
}

function speciesLine(item, key) {
  const name = firstText(item, [
    'scientificName',
    'canonicalName',
    'scientific_name',
    'species',
    'name'
  ]);
  const extras = [
    firstText(item, ['vernacularName', 'commonName', 'common_name', 'englishName']),
    firstText(item, ['taxonRank', 'rank']),
    firstText(item, ['taxonomicStatus', 'status']),
    firstText(item, ['kingdom'])
  ];
  const text = joinParts([name, ...extras]);
  if (text) return text;
  return `GBIF 物种 ${key}`;
}

function pickArray(value) {
  if (Array.isArray(value)) return value;
  for (const field of LIST_FIELDS) {
    if (Array.isArray(value?.[field])) return value[field];
  }
  return [];
}

function extractSpeciesList(payload) {
  const direct = pickArray(payload);
  if (direct.length > 0) return direct;
  return pickArray(payload?.data);
}

function toSearchResult(item) {
  if (!item || typeof item !== 'object') return null;
  const key = pickKey(item);
  if (!key) return null;
  return {
    ref: `${ADAPTER_ID}@species=${key}`,
    text: speciesLine(item, key)
  };
}

function clampLimit(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 8;
  if (parsed <= 0) return 8;
  return Math.min(Math.floor(parsed), 20);
}

function searchAttempts(query, limit) {
  return [
    [TOOLS.search, { query, limit }],
    [TOOLS.search, { query }],
    [TOOLS.search, { q: query, limit }]
  ];
}

function elapsed(started) {
  return Math.max(1, Date.now() - started);
}

export const engine = {
  id: 'gateway.search:gbif-biodiversity-esg-species-868a1c6e',
  group: 'gateway.search',
  name: 'gbif',
  displayName: 'GBIF 物种搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Panthera leo', '雪豹', 'Quercus robur']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const keyword = typeof query === 'string' ? query.trim() : '';
      if (!keyword) {
        return {
          ok: false,
          latencyMs: elapsed(started),
          error: { kind: 'invalid', message: '查询词不能为空' }
        };
      }
      try {
        const limit = clampLimit(options?.recallLimit);
        const payload = await firstOk(ctx, searchAttempts(keyword, limit));
        const results = extractSpeciesList(payload)
          .map(toSearchResult)
          .filter(Boolean)
          .slice(0, limit);
        return { ok: true, latencyMs: elapsed(started), results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: elapsed(started),
          error: { kind: 'api', message: errorText(error) }
        };
      }
    }
  }
};
