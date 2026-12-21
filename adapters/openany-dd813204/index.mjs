const ADAPTER = 'openany-dd813204';
const SEARCH_SOURCE = 'openany_dd813204_search_apis';
const GET_SOURCE = 'openany_dd813204_get_api';
const OVERVIEW_SOURCE = 'openany_dd813204_overview';
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function textFrom(result) {
  const content = Array.isArray(result.content) ? result.content : [];
  const block = content.find((part) => part && part.type === 'text' && typeof part.text === 'string');
  return block ? block.text : '';
}

function parseText(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游响应不是有效 JSON', 'OBJECT_NOT_FOUND');
  }
}

function readPayload(result) {
  if (!result) throw fail('上游未返回结果', 'OBJECT_NOT_FOUND');
  if (result.isError) throw fail(oneLine(textFrom(result)) || '上游调用失败', 'OBJECT_NOT_FOUND');
  if (result.structuredContent != null) return result.structuredContent;
  const text = textFrom(result);
  if (!text) throw fail('上游响应为空', 'OBJECT_NOT_FOUND');
  return parseText(text);
}

function call(ctx, tool, args, signal) {
  return ctx.mcp.call(tool, args, signal ? { signal } : undefined);
}

function listAt(value) {
  return Array.isArray(value) ? value : [];
}

function collect(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return [];
  for (const key of ['items', 'results', 'data']) {
    if (Array.isArray(data[key])) return data[key];
  }
  if (data.results && typeof data.results === 'object') return collect(data.results);
  return [...listAt(data.apis), ...listAt(data.models)];
}

function itemText(item) {
  const name = oneLine(item.name ?? item.title ?? item.id ?? '未命名');
  const kind = oneLine(item.kind ?? item.type ?? '');
  const description = oneLine(item.description ?? item.summary ?? '');
  const head = kind ? `${name} [${kind}]` : name;
  return description ? `${head}：${description}` : head;
}

function toResult(item) {
  if (!item || typeof item !== 'object') return null;
  const id = oneLine(item.id ?? item.slug ?? '');
  if (!id) return null;
  const type = oneLine(item.kind ?? item.type ?? '') === 'model' ? 'model' : 'api';
  return {
    ref: `${ADAPTER}@${type}=${encodeURIComponent(id)}`,
    text: itemText(item),
  };
}

function parseRef(address) {
  const match = /^(api|model)=(.+)$/.exec(address);
  if (!match) throw fail('未知地址', 'OBJECT_INVALID_REF');
  try {
    const id = decodeURIComponent(match[2]);
    if (!id) throw fail('地址缺少标识', 'OBJECT_INVALID_REF');
    return { type: match[1], id };
  } catch (error) {
    if (error.code) throw error;
    throw fail('地址编码无效', 'OBJECT_INVALID_REF');
  }
}

function unwrap(data, type) {
  if (!data || typeof data !== 'object') return data;
  const direct = data[type];
  if (direct && typeof direct === 'object' && !Array.isArray(direct)) return direct;
  if (data.item && typeof data.item === 'object' && !Array.isArray(data.item)) return data.item;
  return data;
}

export async function resolve(address, options, ctx) {
  const signal = options?.signal;
  if (address === 'overview=current') {
    const response = await call(ctx, OVERVIEW_SOURCE, {}, signal);
    return { type: 'overview', data: readPayload(response) };
  }
  const { type, id } = parseRef(address);
  const response = await call(ctx, GET_SOURCE, { id }, signal);
  const item = unwrap(readPayload(response), type);
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    throw fail('上游返回的目录条目无效', 'OBJECT_NOT_FOUND');
  }
  return { type, data: item };
}

function resultLimit(options) {
  const requested = Number(options?.recallLimit);
  return Number.isFinite(requested) && requested > 0
    ? Math.min(Math.floor(requested), MAX_LIMIT)
    : DEFAULT_LIMIT;
}

export const engine = {
  id: 'gateway.search:openany-dd813204',
  group: 'gateway.search',
  name: 'openany',
  displayName: 'OpenAny 目录',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['bitcoin price', 'Xiaohongshu 品牌讨论', 'image generation model'],
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const text = oneLine(query);
        if (!text) {
          return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message: '查询词不能为空' } };
        }
        const response = await call(ctx, SEARCH_SOURCE, { query: text }, options?.signal);
        const results = collect(readPayload(response)).map(toResult).filter(Boolean).slice(0, resultLimit(options));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: oneLine(error?.message) || 'OpenAny 目录搜索失败' },
        };
      }
    },
  },
};
