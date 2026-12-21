const ADAPTER = 'sig-ai-ocean-407c8143';

const BINDINGS = {
  dataset: {
    binding: 'sig_ocean_search_sources',
    args: (id) => ({ query: id, kind: 'dataset' })
  },
  model: {
    binding: 'sig_ocean_search_models',
    args: (id) => ({ query: id })
  }
};

const RECORD_KEYS = ['results', 'items', 'records', 'sources', 'datasets', 'models', 'data'];
const ID_FIELDS = [
  'id', 'slug', 'key', 'uid', 'identifier',
  'source_id', 'dataset_id', 'model_id', 'name', 'title'
];
const TITLE_FIELDS = ['title', 'name', 'label', 'id'];
const DESCRIPTION_FIELDS = ['description', 'summary', 'what', 'abstract', 'access', 'access_method'];

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function parseAddress(address) {
  const match = /^(dataset|model)=(.+)$/.exec(address);
  if (!match) throw invalidRef('未知地址');
  let id = match[2];
  try {
    id = decodeURIComponent(id);
  } catch {
    // 保留原始内容
  }
  if (!id.trim()) throw invalidRef('对象标识为空');
  return { type: match[1], id: id.trim() };
}

function parseResult(result) {
  if (!result) throw new Error('上游返回空结果');
  if (result.isError) {
    const detail = result.content?.find((c) => c.type === 'text')?.text || '读取失败';
    const code = /auth|unauthor|forbidden|401|403/i.test(String(detail))
      ? 'OBJECT_AUTH_REQUIRED'
      : 'OBJECT_UPSTREAM_ERROR';
    throw Object.assign(new Error(String(detail)), { code });
  }
  if (result.structuredContent) return result.structuredContent;
  const text = result.content?.find((c) => c.type === 'text')?.text ?? result.content?.[0]?.text;
  if (!text) throw Object.assign(new Error('上游响应缺少内容'), { code: 'OBJECT_INVALID_RESPONSE' });
  try {
    return JSON.parse(text);
  } catch {
    throw Object.assign(new Error('上游响应不是 JSON'), { code: 'OBJECT_INVALID_RESPONSE' });
  }
}

function findArray(obj) {
  for (const key of RECORD_KEYS) {
    const value = obj[key];
    if (Array.isArray(value)) {
      const records = value.filter(isRecord);
      if (records.length) return records;
    }
  }
  return null;
}

function findNestedArray(obj) {
  for (const value of Object.values(obj)) {
    if (!isRecord(value)) continue;
    const found = findArray(value);
    if (found) return found;
  }
  return [];
}

function extractRecords(payload) {
  if (Array.isArray(payload)) return payload.filter(isRecord);
  if (!isRecord(payload)) return [];
  return findArray(payload) ?? findNestedArray(payload);
}

function recordIds(record) {
  return ID_FIELDS
    .map((field) => record[field])
    .filter((value) => typeof value === 'string' || typeof value === 'number')
    .map((value) => String(value).trim())
    .filter((value) => value.length > 0);
}

function fieldValue(record, fields) {
  for (const field of fields) {
    const value = record[field];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return null;
}

function findRecord(payload, id) {
  const target = id.toLowerCase();
  const records = extractRecords(payload);
  return records.find((record) =>
    recordIds(record).some((candidate) => candidate.toLowerCase() === target)
  ) ?? null;
}

export async function resolve(address, { signal, version }, ctx) {
  const { type, id } = parseAddress(address);
  const def = BINDINGS[type];
  const result = await ctx.mcp.call(def.binding, def.args(id));
  const payload = parseResult(result);
  const record = findRecord(payload, id);
  if (!record) {
    throw Object.assign(new Error('未找到对应对象'), { code: 'OBJECT_NOT_FOUND' });
  }
  return { type, data: record };
}

function toSearchResult(type, record) {
  const ids = recordIds(record);
  if (!ids.length) return null;
  const id = ids[0];
  const title = fieldValue(record, TITLE_FIELDS);
  const description = fieldValue(record, DESCRIPTION_FIELDS);
  const parts = [`[${type}]`, title ?? id];
  if (description) parts.push(String(description));
  const text = parts.join(' — ').replace(/\s+/g, ' ').trim();
  return {
    ref: `${ADAPTER}@${type}=${encodeURIComponent(id)}`,
    text
  };
}

async function searchOne(type, query, ctx) {
  const def = BINDINGS[type];
  try {
    const result = await ctx.mcp.call(def.binding, def.args(query));
    return { type, records: extractRecords(parseResult(result)) };
  } catch (error) {
    return { type, records: [], error: error?.message ? String(error.message) : String(error) };
  }
}

export const engine = {
  id: 'gateway.search:sig-ai-ocean-407c8143',
  group: 'gateway.search',
  name: 'sig-ai-ocean-407c8143',
  displayName: 'SIG.AI Ocean 目录搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['IFCB 浮游生物成像数据集', 'GLONET 海洋物理模型']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const q = String(query ?? '').trim();
      if (!q) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'validation', message: '查询不能为空' }
        };
      }
      const limit = Math.max(1, Math.min(50, Number(options?.recallLimit) || 10));
      const batches = await Promise.all([
        searchOne('dataset', q, ctx),
        searchOne('model', q, ctx)
      ]);
      const errors = batches.filter((batch) => batch.error);
      if (errors.length === batches.length) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: 'api',
            message: errors.map((item) => item.error).join('; ')
          }
        };
      }
      const results = [];
      for (const batch of batches) {
        for (const record of batch.records) {
          const item = toSearchResult(batch.type, record);
          if (item) results.push(item);
        }
      }
      return {
        ok: true,
        latencyMs: Date.now() - started,
        results: results.slice(0, limit)
      };
    }
  }
};
