const ADAPTER_ID = 'ai-pricing-guru-3151bb54';
const SOURCE = 'ai_pricing_guru_3151bb54_list_priced_models';

const LIST_KEYS = ['models', 'items', 'results', 'data'];
const ID_KEYS = ['id', 'modelId', 'model_id', 'model', 'slug'];
const NAME_KEYS = ['name', 'displayName', 'display_name', 'title'];
const PROVIDER_KEYS = ['provider', 'providerId', 'provider_id', 'vendor', 'lab', 'company'];
const PRICE_KEYS = ['pricing', 'prices', 'price', 'rates', 'rateCard', 'rate_card', 'cost', 'costs'];
const UPDATE_KEYS = ['lastUpdated', 'last_updated', 'updatedAt', 'updated_at', 'asOf', 'as_of'];

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function invalidRef() {
  return fail('OBJECT_INVALID_REF', '未知地址');
}

function invalidResponse() {
  return fail('UPSTREAM_INVALID_RESPONSE', '上游返回无法识别的模型列表');
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function firstString(obj, keys) {
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return null;
}

function makeRef(type, key) {
  return `${ADAPTER_ID}@${type}=${encodeURIComponent(key)}`;
}

function modelText(model) {
  return model.name === model.id ? model.id : `${model.name} (${model.id})`;
}

function upstreamError(response) {
  const content = Array.isArray(response?.content) ? response.content : [];
  const item = content.find((entry) => typeof entry?.text === 'string' && entry.text.trim());
  const message = item ? item.text.trim() : '上游工具返回错误';
  return fail('UPSTREAM_ERROR', `读取失败: ${message}`);
}

function decodePayload(response) {
  if (response?.isError) throw upstreamError(response);
  if (response?.structuredContent !== undefined && response.structuredContent !== null) {
    return response.structuredContent;
  }
  const content = Array.isArray(response?.content) ? response.content : [];
  const item = content.find((entry) => typeof entry?.text === 'string' && entry.text.trim());
  if (!item) throw invalidResponse();
  try {
    return JSON.parse(item.text);
  } catch {
    throw invalidResponse();
  }
}

function findModels(data, depth) {
  if (Array.isArray(data)) return data;
  if (depth <= 0 || !isObject(data)) return null;
  for (const key of LIST_KEYS) {
    const found = findModels(data[key], depth - 1);
    if (found) return found;
  }
  return null;
}

function toRecord(item) {
  if (!isObject(item)) throw invalidResponse();
  const id = firstString(item, ID_KEYS);
  if (!id) throw invalidResponse();
  return {
    id,
    record: item,
    name: firstString(item, NAME_KEYS) || id,
    provider: firstString(item, PROVIDER_KEYS)
  };
}

async function listModels(ctx) {
  const response = await ctx.mcp.call(SOURCE, {});
  const payload = decodePayload(response);
  const rows = findModels(payload, 2);
  if (!Array.isArray(rows)) throw invalidResponse();
  return rows.map(toRecord);
}

async function findModel(key, ctx) {
  const wanted = key.trim();
  if (!wanted) throw invalidRef();
  const models = await listModels(ctx);
  const exact = models.find((model) => model.id === wanted);
  if (exact) return exact;
  const lower = wanted.toLowerCase();
  const loose = models.find((model) => model.id.toLowerCase() === lower);
  if (loose) return loose;
  throw fail('OBJECT_NOT_FOUND', `未找到模型: ${wanted}`);
}

function parseRef(address) {
  if (typeof address !== 'string') throw invalidRef();
  const match = /^(model|price|catalog)=(.+)$/.exec(address);
  if (!match) throw invalidRef();
  let key;
  try {
    key = decodeURIComponent(match[2]);
  } catch {
    throw invalidRef();
  }
  if (!key) throw invalidRef();
  return { type: match[1], key };
}

function pickPrice(record) {
  for (const key of PRICE_KEYS) {
    if (Object.prototype.hasOwnProperty.call(record, key) && record[key] !== null && record[key] !== undefined) {
      return { found: true, value: record[key] };
    }
  }
  return { found: false };
}

function pricePayload(model) {
  const picked = pickPrice(model.record);
  if (!picked.found) return model.record;
  const data = { model: model.id, pricing: picked.value };
  if (model.provider) data.provider = model.provider;
  const updated = firstString(model.record, UPDATE_KEYS);
  if (updated) data.lastUpdated = updated;
  return data;
}

function modelObject(model) {
  return {
    type: 'model',
    data: model.record,
    links: {
      price: {
        ref: makeRef('price', model.id),
        text: `${modelText(model)} 的当前单价`
      }
    }
  };
}

function priceObject(model) {
  return {
    type: 'price',
    data: pricePayload(model),
    links: {
      model: {
        ref: makeRef('model', model.id),
        text: modelText(model)
      }
    }
  };
}

async function resolveCatalog(key, ctx) {
  if (key !== 'models') throw invalidRef();
  const models = await listModels(ctx);
  return {
    type: 'catalog',
    data: {
      items: models.map((model) => ({
        ref: makeRef('model', model.id),
        text: modelText(model)
      }))
    }
  };
}

export async function resolve(address, options, ctx) {
  const { type, key } = parseRef(address);
  if (type === 'catalog') return resolveCatalog(key, ctx);
  const model = await findModel(key, ctx);
  return type === 'model' ? modelObject(model) : priceObject(model);
}
