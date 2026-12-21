const ADAPTER = 'tokentide-dd7b6e85';
const LIST_MODELS_SOURCE = 'tokentide_dd7b6e85_list_models';
const GET_MARKET_SOURCE = 'tokentide_dd7b6e85_get_market';
const MODEL_TYPES = ['text', 'image', 'inpaint', 'video', 'tts', 'music'];
const AUTH_PATTERN = /(auth|unauthor|401|sign[ -]?in|login|credential)/i;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  throw error;
}

function resultText(result) {
  if (typeof result.content === 'string') return result.content;
  if (!Array.isArray(result.content)) return '';
  return result.content.filter(isTextPart).map(part => part.text).join('\n');
}

function isTextPart(part) {
  return Boolean(part && typeof part.text === 'string');
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    fail('上游返回非 JSON 内容', 'UPSTREAM_ERROR');
  }
}

function throwUpstream(result) {
  const text = resultText(result).trim();
  if (AUTH_PATTERN.test(text)) fail(`上游需要授权：${text || '未授权'}`, 'OBJECT_AUTH_REQUIRED');
  fail(`上游调用失败：${text || '未知错误'}`, 'UPSTREAM_ERROR');
}

function unwrap(result) {
  if (!result) fail('上游未返回结果', 'UPSTREAM_ERROR');
  if (result.isError) throwUpstream(result);
  if (result.structuredContent != null) return result.structuredContent;
  const text = resultText(result).trim();
  if (!text) fail('上游返回空结果', 'UPSTREAM_ERROR');
  return parseJson(text);
}

function extractModels(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && Array.isArray(payload.data)) return payload.data;
  if (payload && Array.isArray(payload.models)) return payload.models;
  fail('模型目录响应格式无法识别', 'UPSTREAM_ERROR');
}

async function listModelsByType(ctx, type) {
  const result = await ctx.mcp.call(LIST_MODELS_SOURCE, { type });
  return extractModels(unwrap(result));
}

async function findModel(ctx, id) {
  let lastError = null;
  for (const type of MODEL_TYPES) {
    try {
      const list = await listModelsByType(ctx, type);
      const hit = list.find(model => model && model.id === id);
      if (hit) return hit;
    } catch (error) {
      lastError = error;
    }
  }
  if (lastError) throw lastError;
  fail(`未找到模型 ${id}`, 'OBJECT_NOT_FOUND');
}

function collectModels(list, out, seen) {
  for (const model of list) {
    if (!model || typeof model.id !== 'string' || seen.has(model.id)) continue;
    seen.add(model.id);
    out.push(model);
  }
}

async function listAllModels(ctx) {
  const settled = await Promise.allSettled(MODEL_TYPES.map(type => listModelsByType(ctx, type)));
  const out = [];
  const seen = new Set();
  let firstError = null;
  let ok = 0;
  for (const item of settled) {
    if (item.status === 'fulfilled') {
      ok += 1;
      collectModels(item.value, out, seen);
    } else if (!firstError) {
      firstError = item.reason;
    }
  }
  if (ok === 0 && firstError) throw firstError;
  return out;
}

function makeRef(kind, value) {
  return `${ADAPTER}@${kind}=${encodeURIComponent(value)}`;
}

function decodeValue(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    fail('地址编码无效', 'OBJECT_INVALID_REF');
  }
}

function normalizeQuery(query) {
  return String(query == null ? '' : query).trim().toLowerCase();
}

function recallLimit(options) {
  const raw = Number(options && options.recallLimit);
  if (!Number.isFinite(raw) || raw <= 0) return 20;
  return Math.min(Math.floor(raw), 50);
}

function modelText(model) {
  return [model.id, model.name, model.type, model.description]
    .filter(value => typeof value === 'string' && value.length > 0)
    .join(' ');
}

function matches(model, query) {
  if (!model || typeof model.id !== 'string') return false;
  const haystack = modelText(model).toLowerCase();
  return query.split(/\s+/).every(token => haystack.includes(token));
}

function oneLine(text) {
  return String(text).replace(/\s+/g, ' ').trim();
}

function describeModel(model) {
  const parts = [model.id];
  if (model.name) parts.push(model.name);
  if (model.type) parts.push(`[${model.type}]`);
  if (model.description) parts.push(model.description);
  return oneLine(parts.join(' · ')).slice(0, 600);
}

function buildResults(models, query, limit) {
  const seen = new Set();
  const results = [];
  for (const model of models) {
    if (results.length >= limit) break;
    if (!matches(model, query) || seen.has(model.id)) continue;
    seen.add(model.id);
    results.push({
      ref: makeRef('model', model.id),
      text: describeModel(model)
    });
  }
  return results;
}

async function resolveModel(ctx, id) {
  const model = await findModel(ctx, id);
  return {
    type: 'model',
    data: model,
    links: {
      price: { ref: makeRef('price', id), text: `${id} 的定价信息` },
      table: { ref: makeRef('table', 'current'), text: '当前潮汐表' }
    }
  };
}

async function resolvePrice(ctx, id) {
  const model = await findModel(ctx, id);
  const pricing = model && model.tokentide;
  if (!pricing || typeof pricing !== 'object') {
    fail(`模型 ${id} 未提供定价信息`, 'OBJECT_NOT_FOUND');
  }
  return {
    type: 'price',
    data: { model_id: id, ...pricing },
    links: {
      model: { ref: makeRef('model', id), text: `${id} 的模型目录` },
      table: { ref: makeRef('table', 'current'), text: '当前潮汐表' }
    }
  };
}

async function resolveTable(ctx) {
  const result = await ctx.mcp.call(GET_MARKET_SOURCE, {});
  const market = unwrap(result);
  if (!market || typeof market !== 'object' || Array.isArray(market)) {
    fail('潮汐表响应格式无法识别', 'UPSTREAM_ERROR');
  }
  return { type: 'table', data: market };
}

export async function resolve(address, _context, ctx) {
  const modelMatch = /^model=(.+)$/.exec(address);
  if (modelMatch) return resolveModel(ctx, decodeValue(modelMatch[1]));
  const priceMatch = /^price=(.+)$/.exec(address);
  if (priceMatch) return resolvePrice(ctx, decodeValue(priceMatch[1]));
  if (address === 'table=current') return resolveTable(ctx);
  fail('未知地址', 'OBJECT_INVALID_REF');
}

export const engine = {
  id: 'gateway.search:tokentide-dd7b6e85',
  group: 'gateway.search',
  name: 'tokentide-dd7b6e85',
  displayName: 'Tokentide 模型与价格',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['muse-image-2', 'kling video', 'lyria music']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const normalized = normalizeQuery(query);
        if (!normalized) {
          return { ok: true, latencyMs: Date.now() - started, results: [] };
        }
        const models = await listAllModels(ctx);
        const results = buildResults(models, normalized, recallLimit(options));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error.message || '搜索失败' }
        };
      }
    }
  }
};
