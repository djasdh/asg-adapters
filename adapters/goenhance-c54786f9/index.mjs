const ADAPTER_ID = 'goenhance-c54786f9';
const LIST_TOOL = 'goenhance_list_models';
const CATALOG_REF = `${ADAPTER_ID}@models`;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function cleanText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw fail('OBJECT_ABORTED', '操作已取消');
}

function normalizeModel(raw) {
  if (!raw || typeof raw !== 'object') {
    throw fail('UPSTREAM_INVALID_RESPONSE', 'GoEnhance 模型条目格式异常');
  }
  if (!isNonEmptyString(raw.id) || !isNonEmptyString(raw.name) || !isNonEmptyString(raw.kind)) {
    throw fail('UPSTREAM_INVALID_RESPONSE', 'GoEnhance 模型条目缺少必要字段');
  }
  return raw;
}

function parseText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const block = content.find((item) => item?.type === 'text') ?? content[0];
  if (typeof block?.text !== 'string') {
    throw fail('UPSTREAM_INVALID_RESPONSE', 'GoEnhance 返回了无法解析的结果');
  }
  try {
    return JSON.parse(block.text);
  } catch {
    throw fail('UPSTREAM_INVALID_RESPONSE', 'GoEnhance 返回了无效的 JSON');
  }
}

function parseModels(result) {
  if (result?.isError) {
    throw fail(
      'UPSTREAM_ERROR',
      cleanText(result?.content?.[0]?.text) || 'GoEnhance 模型目录读取失败',
    );
  }
  const data = result?.structuredContent ?? parseText(result);
  if (!data || !Array.isArray(data.models)) {
    throw fail('UPSTREAM_INVALID_RESPONSE', 'GoEnhance 模型目录响应格式异常');
  }
  return data.models.map(normalizeModel);
}

async function listModels(ctx, args) {
  const result = await ctx.mcp.call(LIST_TOOL, args);
  return parseModels(result);
}

function modelRef(id) {
  return `${ADAPTER_ID}@model=${encodeURIComponent(id)}`;
}

function summary(model) {
  const kind = cleanText(model.kind);
  const provider = cleanText(model.provider);
  const tags = provider ? `${kind} / ${provider}` : kind;
  const name = cleanText(model.name) || model.id;
  const head = `${model.id}（${name}，${tags}）`;
  const description = cleanText(model.description);
  return description ? `${head}：${description}` : head;
}

function itemRecord(model) {
  return { ref: modelRef(model.id), text: summary(model) };
}

function parseModelAddress(address) {
  const match = /^model=(.+)$/.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '未知地址');
  let id;
  try {
    id = decodeURIComponent(match[1]);
  } catch {
    throw fail('OBJECT_INVALID_REF', '模型 ID 编码无效');
  }
  if (!id || id.trim() !== id) throw fail('OBJECT_INVALID_REF', '模型 ID 无效');
  return id;
}

async function findModel(ctx, id) {
  const models = await listModels(ctx, { query: id });
  const found = models.find((model) => model.id === id);
  if (!found) throw fail('OBJECT_NOT_FOUND', `未找到模型：${id}`);
  return found;
}

export async function resolve(address, { signal }, ctx) {
  throwIfAborted(signal);
  if (address === 'models') {
    const models = await listModels(ctx, {});
    return { type: 'collection', data: { items: models.map(itemRecord) } };
  }
  const id = parseModelAddress(address);
  const model = await findModel(ctx, id);
  return {
    type: 'model',
    data: model,
    links: {
      catalog: { ref: CATALOG_REF, text: 'GoEnhance 模型目录' },
    },
  };
}

function limitOf(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 10;
}

export const engine = {
  id: 'gateway.search:goenhance-c54786f9',
  group: 'gateway.search',
  name: 'goenhance',
  displayName: 'GoEnhance 模型',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Kling', 'Nano Banana'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      try {
        throwIfAborted(options?.signal);
        const models = await listModels(ctx, { query: cleanText(query) });
        throwIfAborted(options?.signal);
        const results = models.slice(0, limitOf(options?.recallLimit)).map(itemRecord);
        return { ok: true, latencyMs: Date.now() - startedAt, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: {
            kind: 'api',
            message: cleanText(error?.message) || 'GoEnhance 模型搜索失败',
          },
        };
      }
    },
  },
};
