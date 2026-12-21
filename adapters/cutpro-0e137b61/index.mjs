const ADAPTER_ID = 'cutpro-0e137b61';
const MODEL_ID = /^[A-Za-z0-9][^\s@#]*$/;
const GENERATION_ID = /^\d+$/;

const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const textOf = (value) => (typeof value === 'string' ? value : '');
const errorMessage = (err) => (err instanceof Error ? err.message : String(err));
const modelRef = (id) => `${ADAPTER_ID}@model=${id}`;

function codedError(message, code) {
  return Object.assign(new Error(message), { code });
}

function classify(message, fallback) {
  if (/\b(?:401|403)\b|unauthori[sz]ed|forbidden|api[ _-]?key|bearer|oauth/i.test(message)) return 'OBJECT_AUTH_REQUIRED';
  if (/\b404\b|not[ _-]?found/i.test(message)) return 'OBJECT_NOT_FOUND';
  return fallback;
}

function isTextPart(part) {
  return isRecord(part) && part.type === 'text' && typeof part.text === 'string';
}

function textPart(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content.find(isTextPart);
}

function tryParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function errorText(result) {
  const part = textPart(result);
  return part ? part.text : '上游工具返回错误';
}

function payloadFrom(result) {
  if (result && result.isError === true) {
    const message = errorText(result);
    throw codedError(`CutPro 读取失败：${message}`, classify(message, 'OBJECT_UPSTREAM_ERROR'));
  }
  if (isRecord(result?.structuredContent)) return result.structuredContent;
  const part = textPart(result);
  if (!part) throw codedError('CutPro 未返回 JSON 数据', 'OBJECT_UPSTREAM_ERROR');
  const data = tryParse(part.text);
  if (!isRecord(data)) throw codedError('CutPro 返回内容不是 JSON 对象', 'OBJECT_UPSTREAM_ERROR');
  return data;
}

async function invoke(ctx, source, args) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (err) {
    const message = errorMessage(err);
    throw codedError(`CutPro 调用失败：${message}`, classify(message, 'OBJECT_UPSTREAM_ERROR'));
  }
  return payloadFrom(result);
}

function isUsableModel(model) {
  return isRecord(model) && typeof model.id === 'string' && model.id.length > 0;
}

async function callModels(ctx, args) {
  const data = await invoke(ctx, 'cutpro_list_models', args);
  if (!Array.isArray(data.models)) throw codedError('CutPro 模型目录格式异常', 'OBJECT_UPSTREAM_ERROR');
  return data.models.filter(isUsableModel);
}

function isModelId(id) {
  return typeof id === 'string' && id.length > 0 && id.length <= 200 && MODEL_ID.test(id);
}

async function resolveModel(id, ctx) {
  if (!isModelId(id)) throw codedError('模型 ID 无效', 'OBJECT_INVALID_REF');
  const models = await callModels(ctx, {});
  const model = models.find((item) => item.id === id);
  if (!model) throw codedError(`未找到模型 ${id}`, 'OBJECT_NOT_FOUND');
  return { type: 'model', data: model };
}

async function resolveGeneration(id, ctx) {
  if (!GENERATION_ID.test(id)) throw codedError('生成任务 ID 无效', 'OBJECT_INVALID_REF');
  const data = await invoke(ctx, 'cutpro_get_generation', { id });
  if (typeof data.id !== 'string' || data.id.length === 0) throw codedError('CutPro 生成任务格式异常', 'OBJECT_UPSTREAM_ERROR');
  const result = { type: 'generation', data };
  if (isModelId(data.model)) {
    result.links = { model: { ref: modelRef(data.model), text: `生成所用模型 ${data.model}` } };
  }
  return result;
}

export async function resolve(address, options, ctx) {
  const match = /^(model|generation)=(.+)$/.exec(address);
  if (!match) throw codedError('未知地址，应为 model=<id> 或 generation=<id>', 'OBJECT_INVALID_REF');
  if (match[1] === 'model') return resolveModel(match[2], ctx);
  return resolveGeneration(match[2], ctx);
}

function priceEntry(entry) {
  const credits = typeof entry.credits === 'number' ? entry.credits : null;
  const unit = textOf(entry.unit);
  const price = credits === null ? '价格见详情' : `${credits} 积分${unit ? `/${unit}` : ''}`;
  const detail = [textOf(entry.mode), textOf(entry.resolution)].filter(Boolean).join(' ');
  return detail ? `${price} (${detail})` : price;
}

function priceText(model) {
  const entries = Array.isArray(model.pricing) ? model.pricing.filter(isRecord) : [];
  if (entries.length > 0) return entries.slice(0, 3).map(priceEntry).join('; ');
  return model.priced_by_request === true ? '按次计价' : '';
}

function summarizeModel(model) {
  const bits = [textOf(model.name) || model.id, `ID ${model.id}`];
  if (textOf(model.kind)) bits.push(`类型 ${model.kind}`);
  if (textOf(model.maker)) bits.push(`厂商 ${model.maker}`);
  if (model.featured === true) bits.push('精选');
  const price = priceText(model);
  if (price) bits.push(`价格 ${price}`);
  return bits.join(' | ').replace(/\s+/g, ' ').slice(0, 600);
}

function toSearchResult(model) {
  return { ref: modelRef(model.id), text: summarizeModel(model) };
}

function limitOf(options) {
  const raw = Number(options && options.recallLimit);
  if (!Number.isFinite(raw) || raw <= 0) return 10;
  return Math.min(Math.trunc(raw), 50);
}

export const engine = {
  id: 'gateway.search:cutpro',
  group: 'gateway.search',
  name: 'cutpro',
  displayName: 'CutPro 模型目录',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Veo video model', 'Suno music model', 'image generation model']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      if (options?.signal?.aborted) {
        return { ok: false, latencyMs: 0, error: { kind: 'api', message: '搜索已取消' } };
      }
      const q = typeof query === 'string' ? query.trim() : '';
      if (!q) return { ok: true, latencyMs: Date.now() - started, results: [] };
      try {
        const models = await callModels(ctx, { q });
        const results = models.slice(0, limitOf(options)).map(toSearchResult);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: errorMessage(err) }
        };
      }
    }
  }
};
