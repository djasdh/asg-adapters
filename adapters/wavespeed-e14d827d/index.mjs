// WaveSpeed 单源适配器：只暴露只读业务能力。
// 业务对象：模型目录中的模型（model）。
// 业务能力：关键词搜索模型候选 + 按已知模型 ref 冷启动读取模型详情。

const ADAPTER_ID = 'wavespeed-e14d827d';
const LIST_MODELS = 'wavespeed_e14d827d_list_models';
const GET_MODEL_SCHEMA = 'wavespeed_e14d827d_get_model_schema';

// 与上游 src/lib/ids.ts 的 MODEL_ID_PATTERN 保持一致，避免拼出不可解析的 ref。
const MODEL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*(\/[A-Za-z0-9][A-Za-z0-9._-]*){1,3}$/;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function textOf(result) {
  const first = Array.isArray(result?.content) ? result.content[0] : undefined;
  return typeof first?.text === 'string' ? first.text : '';
}

function mapToolError(text) {
  const message = String(text ?? '').trim() || '上游工具返回错误';
  if (/unknown model/i.test(message)) return fail(message, 'OBJECT_NOT_FOUND');
  if (/(api key|unauthorized|forbidden|\b401\b|\b403\b)/i.test(message)) {
    return fail(message, 'OBJECT_AUTH_REQUIRED');
  }
  return fail(message, 'UPSTREAM_ERROR');
}

function parseText(text, tool) {
  try {
    const parsed = JSON.parse(text);
    if (isObject(parsed)) return parsed;
  } catch {
    // 落到下方的统一错误
  }
  throw fail(`上游 ${tool} 返回了无法解析的响应`, 'UPSTREAM_INVALID_RESPONSE');
}

function parsePayload(result, tool) {
  if (result?.isError) throw mapToolError(textOf(result));
  const data = result?.structuredContent ?? parseText(textOf(result), tool);
  if (!isObject(data)) throw fail(`上游 ${tool} 返回的数据不是对象`, 'UPSTREAM_INVALID_RESPONSE');
  return data;
}

function modelRef(model) {
  const id = model?.model_id;
  if (typeof id !== 'string' || !MODEL_ID_PATTERN.test(id)) return null;
  return `${ADAPTER_ID}@model=${id}`;
}

function clampLimit(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 10;
  return Math.min(200, Math.max(1, Math.floor(n)));
}

function summarizeModel(model) {
  const clean = (value) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');
  const description = clean(model.description);
  const name = clean(model.name) || model.model_id;
  const parts = [name, `(${model.model_id})`];
  if (model.type) parts.push(`[${clean(model.type)}]`);
  if (model.base_price !== undefined) parts.push(`基础价 ${model.base_price}`);
  if (description) parts.push(`— ${description}`);
  return parts.join(' ').slice(0, 600);
}

function normalizeModel(data, modelId) {
  const valid =
    typeof data.model_id === 'string' &&
    Array.isArray(data.required) &&
    isObject(data.properties) &&
    Array.isArray(data.property_order);
  if (!valid) throw fail('上游 get_model_schema 响应缺少必要字段', 'UPSTREAM_INVALID_RESPONSE');
  if (data.model_id !== modelId) {
    throw fail(`上游返回模型 ${data.model_id}，与请求 ${modelId} 不一致`, 'UPSTREAM_INVALID_RESPONSE');
  }
  return data;
}

async function runSearch(query, options, ctx) {
  const args = { limit: clampLimit(options?.recallLimit) };
  const keyword = typeof query === 'string' ? query.trim() : '';
  if (keyword) args.query = keyword;
  const result = await ctx.mcp.call(LIST_MODELS, args);
  const data = parsePayload(result, 'list_models');
  if (!Array.isArray(data.models)) {
    throw fail('上游 list_models 响应缺少 models 数组', 'UPSTREAM_INVALID_RESPONSE');
  }
  const results = [];
  for (const model of data.models) {
    const ref = modelRef(model);
    if (ref) results.push({ ref, text: summarizeModel(model) });
  }
  return results;
}

export async function resolve(address, { signal, version }, ctx) {
  const match = /^model=(.+)$/.exec(address);
  if (!match) throw fail(`未知地址：${address}`, 'OBJECT_INVALID_REF');
  const modelId = match[1];
  if (!MODEL_ID_PATTERN.test(modelId)) throw fail(`无效模型地址：${modelId}`, 'OBJECT_INVALID_REF');
  const result = await ctx.mcp.call(GET_MODEL_SCHEMA, { model: modelId });
  const data = parsePayload(result, 'get_model_schema');
  return { type: 'model', data: normalizeModel(data, modelId) };
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'WaveSpeed 模型目录',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['seedream', 'seedance video', 'nano banana image']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const results = await runSearch(query, options, ctx);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: err?.message || String(err) }
        };
      }
    }
  }
};
