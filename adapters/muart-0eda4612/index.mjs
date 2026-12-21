const ADAPTER = 'muart-0eda4612';
const TOOL = 'models_list';
const REF_PATTERN = /^model=([^&#\s]+)$/;
const LIST_KEYS = ['models', 'items', 'data', 'results'];

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function nonEmptyString(value) {
  if (typeof value !== 'string') return '';
  return value.trim();
}

function messageFrom(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((item) => item && item.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text.trim())
    .filter(Boolean)
    .join(' ')
    .slice(0, 500);
}

function classify(message, fallback) {
  const detail = nonEmptyString(message).slice(0, 400);
  if (/unauthor|forbidden|api[\s_-]?key|bearer|token|401|403/i.test(detail)) {
    return fail(`Muart 需要有效凭据（Authorization: Bearer ...）${detail ? `：${detail}` : ''}`, 'OBJECT_AUTH_REQUIRED');
  }
  return fail(`${fallback}${detail ? `：${detail}` : ''}`, 'OBJECT_UPSTREAM_ERROR');
}

function decodePayload(result) {
  const structured = result?.structuredContent;
  if (structured) return structured;
  const text = messageFrom(result);
  if (!text) throw fail('Muart models_list 未返回内容', 'OBJECT_UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('Muart models_list 返回的文本不是 JSON', 'OBJECT_UPSTREAM_ERROR');
  }
}

async function callModels(ctx) {
  let result;
  try {
    result = await ctx.mcp.call(TOOL, {});
  } catch (error) {
    throw classify(error?.message ?? String(error), '调用 Muart models_list 失败');
  }
  if (result?.isError) {
    throw classify(messageFrom(result), 'Muart models_list 返回错误');
  }
  return decodePayload(result);
}

function firstArray(value, keys) {
  if (Array.isArray(value)) return value;
  if (value === null || typeof value !== 'object') return null;
  for (const key of keys) {
    if (Array.isArray(value[key])) return value[key];
  }
  return null;
}

function extractModels(payload) {
  const direct = firstArray(payload, LIST_KEYS);
  if (direct) return direct;
  for (const key of LIST_KEYS) {
    const container = payload && typeof payload === 'object' ? payload[key] : null;
    const nested = firstArray(container, ['models', 'items', 'results']);
    if (nested) return nested;
  }
  throw fail('无法识别 Muart models_list 的列表结构', 'OBJECT_UPSTREAM_ERROR');
}

async function listModels(ctx) {
  return extractModels(await callModels(ctx));
}

function modelId(model) {
  if (typeof model === 'string') return model.trim();
  if (!model) return '';
  if (typeof model !== 'object') return '';
  for (const key of ['id', 'model_id', 'slug', 'model', 'name']) {
    const value = nonEmptyString(model[key]);
    if (value) return value;
  }
  return '';
}

function modelRef(id) {
  return `${ADAPTER}@model=${encodeURIComponent(id)}`;
}

function decodeId(raw) {
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    throw fail('模型 ID 的 URL 编码无效', 'OBJECT_INVALID_REF');
  }
}

function scalar(model, keys) {
  if (!model || typeof model !== 'object') return '';
  for (const key of keys) {
    const text = nonEmptyString(model[key]);
    if (text) return text;
  }
  return '';
}

function labelFor(name, id) {
  return name && name !== id ? `${name} (${id})` : id;
}

function summarize(model, id) {
  const name = scalar(model, ['name', 'title', 'display_name']);
  const category = scalar(model, ['category', 'type', 'media_type', 'output_type']);
  const provider = scalar(model, ['provider', 'vendor', 'company']);
  const description = scalar(model, ['description', 'summary', 'tagline']);
  const parts = [labelFor(name, id)];
  if (category) parts.push(`分类：${category}`);
  if (provider) parts.push(`提供方：${provider}`);
  if (description) parts.push(description);
  return parts.join('；').replace(/\s+/g, ' ').slice(0, 500);
}

function matches(model, queryTokens) {
  let haystack;
  try {
    haystack = JSON.stringify(model).toLowerCase();
  } catch {
    haystack = String(model).toLowerCase();
  }
  return queryTokens.every((token) => haystack.includes(token));
}

export async function resolve(address, { signal, version }, ctx) {
  const match = REF_PATTERN.exec(address);
  if (!match) throw fail('未知的模型地址，应为 model=<model_id>', 'OBJECT_INVALID_REF');
  const wanted = decodeId(match[1]);
  if (!wanted) throw fail('模型 ID 不能为空', 'OBJECT_INVALID_REF');

  const models = await listModels(ctx);
  const found = models.find((model) => modelId(model).toLowerCase() === wanted.toLowerCase());
  if (!found) throw fail(`未找到 Muart 模型：${wanted}`, 'OBJECT_NOT_FOUND');

  const data = typeof found === 'string' ? { id: found.trim() } : found;
  return { type: 'model', data };
}

export const engine = {
  id: 'gateway.search:muart-0eda4612',
  group: 'gateway.search',
  name: 'muart',
  displayName: 'Muart 模型搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['kling', 'video', 'image']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const queryTokens = String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 12);
        if (queryTokens.length === 0) {
          return { ok: true, latencyMs: Date.now() - started, results: [] };
        }

        const requested = Math.floor(Number(options?.recallLimit));
        const limit = Number.isFinite(requested) && requested > 0 ? Math.min(requested, 50) : 10;
        const models = await listModels(ctx);
        const results = models
          .filter((model) => modelId(model) && matches(model, queryTokens))
          .slice(0, limit)
          .map((model) => {
            const id = modelId(model);
            return { ref: modelRef(id), text: summarize(model, id) };
          });

        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: 'api',
            message: error?.message ? error.message : String(error)
          }
        };
      }
    }
  }
};
