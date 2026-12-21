const ADAPTER_ID = 'farsirouter-5a4d251f';
const ENGINE_ID = `gateway.search:${ADAPTER_ID}`;
const TOOL_GET_MODEL = 'farsirouter_get_model';
const TOOL_SEARCH_MODELS = 'farsirouter_search_models';

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function textContent(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const textPart = content.find((part) => part?.type === 'text' && typeof part.text === 'string');
  return textPart?.text ?? '';
}

function upstreamError(result) {
  const detail = oneLine(textContent(result));
  return fail(detail ? `FarsiRouter 返回错误：${detail}` : 'FarsiRouter 工具返回错误');
}

function payloadOf(result) {
  if (!result || result.isError) throw upstreamError(result);
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = textContent(result);
  if (!text) throw fail('FarsiRouter 未返回内容');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function fetchModel(modelId, ctx) {
  const raw = await ctx.mcp.call(TOOL_GET_MODEL, { model_id: modelId });
  const data = payloadOf(raw);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw fail('FarsiRouter 返回的模型数据格式无效');
  }
  return data;
}

function decodeModelId(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw fail('模型地址编码无效', 'OBJECT_INVALID_REF');
  }
}

function modelRows(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return null;
  for (const key of ['models', 'items', 'results', 'data', 'rows']) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  return null;
}

function modelIdOf(row) {
  if (!row || typeof row !== 'object') return '';
  for (const key of ['id', 'model_id', 'modelId', 'slug', 'model']) {
    const value = row[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number') return String(value);
  }
  return '';
}

async function searchModels(query, ctx) {
  const raw = await ctx.mcp.call(TOOL_SEARCH_MODELS, { query });
  const rows = modelRows(payloadOf(raw));
  if (!rows) throw fail('FarsiRouter 模型搜索响应格式无法识别');
  return rows;
}

function buildResults(rows, recallLimit) {
  const limit = Number.isInteger(recallLimit) && recallLimit > 0 ? recallLimit : 20;
  const results = [];
  for (const row of rows) {
    if (results.length >= limit) break;
    const id = modelIdOf(row);
    if (!id) continue;
    const text = oneLine(JSON.stringify(row));
    if (!text) continue;
    results.push({
      ref: `${ADAPTER_ID}@model=${encodeURIComponent(id)}`,
      text
    });
  }
  return results;
}

function failedSearch(startedAt, message) {
  return {
    ok: false,
    latencyMs: Date.now() - startedAt,
    error: {
      kind: 'api',
      message: oneLine(message) || 'FarsiRouter 模型搜索失败'
    }
  };
}

export async function resolve(address, { signal, version }, ctx) {
  const match = /^model=(.+)$/.exec(String(address ?? ''));
  if (!match) {
    throw fail('未知地址，应为 model=<model_id>', 'OBJECT_INVALID_REF');
  }
  const modelId = decodeModelId(match[1]);
  if (!modelId) {
    throw fail('模型地址缺少 model_id', 'OBJECT_INVALID_REF');
  }
  const data = await fetchModel(modelId, ctx);
  return { type: 'model', data };
}

export const engine = {
  id: ENGINE_ID,
  group: 'gateway.search',
  name: 'farsirouter',
  displayName: 'FarsiRouter 模型价格搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        '支持工具调用的最便宜文本模型',
        'claude-sonnet-4.6 价格',
        'Claude 模型'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      const normalized = oneLine(query);
      if (!normalized) return failedSearch(startedAt, '搜索关键词不能为空');
      if (options?.signal?.aborted) return failedSearch(startedAt, '搜索已取消');
      try {
        const rows = await searchModels(normalized, ctx);
        if (options?.signal?.aborted) return failedSearch(startedAt, '搜索已取消');
        return {
          ok: true,
          latencyMs: Date.now() - startedAt,
          results: buildResults(rows, options?.recallLimit)
        };
      } catch (error) {
        return failedSearch(startedAt, error?.message);
      }
    }
  }
};
