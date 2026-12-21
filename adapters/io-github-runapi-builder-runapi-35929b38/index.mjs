const ADAPTER_ID = 'io-github-runapi-builder-runapi-35929b38';

const TOOL = {
  listModels: 'runapi_list_models',
  getModelInfo: 'runapi_get_model_info',
  checkBalance: 'runapi_check_balance'
};

function contentText(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  for (const block of blocks) {
    if (block && block.type === 'text' && typeof block.text === 'string') return block.text;
  }
  return '';
}

function parsePayload(result) {
  if (result?.structuredContent !== undefined) return result.structuredContent;
  const text = contentText(result);
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function classifyError(message) {
  const text = String(message || '').toLowerCase();
  if (/(unauthor|forbidden|api[ _-]?key|login|credential|401|403)/.test(text)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/(not found|no such|unknown model|404)/.test(text)) {
    return 'OBJECT_NOT_FOUND';
  }
  return 'OBJECT_UPSTREAM_ERROR';
}

async function callTool(ctx, name, args) {
  const result = await ctx.mcp.call(name, args);
  if (result?.isError) {
    const message = contentText(result) || '上游工具返回错误';
    throw Object.assign(new Error(message), { code: classifyError(message) });
  }
  return parsePayload(result);
}

function textField(value, keys) {
  if (!value || typeof value !== 'object') return '';
  for (const key of keys) {
    const field = value[key];
    if (typeof field === 'string' && field.trim()) return field.trim();
  }
  return '';
}

function modelId(record) {
  if (typeof record === 'string') return record.trim();
  if (!record || typeof record !== 'object') return '';
  return textField(record, ['slug', 'model_slug', 'model', 'id']);
}

function asList(payload) {
  if (Array.isArray(payload)) return payload;
  for (const key of ['models', 'items', 'results', 'data']) {
    if (Array.isArray(payload?.[key])) return payload[key];
  }
  return [];
}

function compactText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function modelRef(record) {
  const id = modelId(record);
  if (!id) return '';
  const parts = [`model=${encodeURIComponent(id)}`];
  if (record && typeof record === 'object') {
    for (const key of ['service', 'action']) {
      const value = textField(record, [key]);
      if (value) parts.push(`${key}=${encodeURIComponent(value)}`);
    }
  }
  return parts.join('&');
}

function modelText(record, id) {
  if (typeof record === 'string') return compactText(record);
  const label = textField(record, ['name', 'display_name', 'displayName', 'title']) || id;
  const details = ['service', 'action', 'modality', 'description', 'summary']
    .map((key) => textField(record, [key]))
    .filter(Boolean);
  return compactText([label, ...details].join(' — '));
}

function searchHaystack(record) {
  if (typeof record === 'string') return record.toLowerCase();
  try {
    return JSON.stringify(record).toLowerCase();
  } catch {
    return '';
  }
}

function filterModels(payload, query, recallLimit) {
  const terms = compactText(query).toLowerCase().split(/\s+/).filter(Boolean);
  const numericLimit = Number(recallLimit);
  const limit = Number.isFinite(numericLimit) ? Math.max(1, Math.min(Math.floor(numericLimit), 50)) : 20;

  return asList(payload)
    .map((record) => ({ record, id: modelId(record) }))
    .filter((entry) => entry.id)
    .filter((entry) => {
      const haystack = searchHaystack(entry.record);
      return terms.every((term) => haystack.includes(term));
    })
    .slice(0, limit)
    .map((entry) => ({
      ref: modelRef(entry.record),
      text: modelText(entry.record, entry.id)
    }))
    .filter((item) => item.ref);
}

function buildInfoArgs(slug, service, action) {
  const args = { model: slug };
  if (service) args.service = service;
  if (action) args.action = action;
  return args;
}

function invalidRef() {
  return Object.assign(new Error('无效的对象地址'), { code: 'OBJECT_INVALID_REF' });
}

async function findModelRecord(ctx, slug, service, action) {
  const payload = await callTool(ctx, TOOL.listModels, {});
  const target = slug.toLowerCase();
  const entries = asList(payload)
    .map((record) => ({ record, id: modelId(record) }))
    .filter((entry) => entry.id);
  const match = entries.find((entry) => entry.id.toLowerCase() === target)
    || entries.find((entry) => entry.id.toLowerCase().includes(target)
      || searchHaystack(entry.record).includes(target));
  if (!match) return null;
  return {
    id: match.id,
    service: service || textField(match.record, ['service']),
    action: action || textField(match.record, ['action'])
  };
}

async function resolveModel(address, ctx) {
  const params = new URLSearchParams(address);
  const slug = (params.get('model') || '').trim();
  if (!slug) throw invalidRef();
  const service = (params.get('service') || '').trim();
  const action = (params.get('action') || '').trim();

  try {
    const data = await callTool(ctx, TOOL.getModelInfo, buildInfoArgs(slug, service, action));
    return { type: 'model', data };
  } catch (error) {
    const fallback = await findModelRecord(ctx, slug, service, action).catch(() => null);
    if (!fallback) throw error;
    const data = await callTool(
      ctx,
      TOOL.getModelInfo,
      buildInfoArgs(fallback.id, fallback.service, fallback.action)
    );
    return { type: 'model', data };
  }
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string' || !address) throw invalidRef();
  if (address === 'user=me') {
    const data = await callTool(ctx, TOOL.checkBalance, {});
    return { type: 'user', data };
  }
  if (address.startsWith('model=')) return resolveModel(address, ctx);
  throw invalidRef();
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: 'runapi_models',
  displayName: 'RunAPI 模型目录',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['image generation', 'video generation', 'audio generation']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      try {
        const payload = await callTool(ctx, TOOL.listModels, {});
        const results = filterModels(payload, query, options?.recallLimit);
        return { ok: true, latencyMs: Date.now() - startedAt, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: {
            kind: error?.code === 'OBJECT_AUTH_REQUIRED' ? 'auth' : 'api',
            message: error?.message || 'RunAPI 模型目录检索失败'
          }
        };
      }
    }
  }
};
