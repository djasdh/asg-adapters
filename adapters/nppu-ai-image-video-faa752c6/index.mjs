const ADAPTER_ID = 'nppu-ai-image-video-faa752c6';
const SEARCH_ENGINE_ID = 'gateway.search:nppu-ai-image-video-faa752c6';
const DEFAULT_LIMIT = 20;

function adapterError(code, message, cause) {
  const error = new Error(message);
  error.code = code;
  if (cause) error.cause = cause;
  return error;
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function resultText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter(part => part && part.type === 'text' && typeof part.text === 'string')
    .map(part => part.text)
    .join('\n');
}

function resultError(result) {
  if (!result || typeof result !== 'object') {
    return adapterError('UPSTREAM_INVALID_RESPONSE', 'NPPU 返回了空响应');
  }
  if (result.isError !== true) return null;
  const text = resultText(result);
  if (/unauthor|forbidden|api[- ]?key|oauth|sign.?in|login|token|401|403|登录|授权|密钥/i.test(text)) {
    return adapterError('OBJECT_AUTH_REQUIRED', 'NPPU 需要登录或 API Key 才能读取该内容');
  }
  const detail = oneLine(text).slice(0, 300);
  return adapterError('UPSTREAM_ERROR', detail ? `NPPU 工具调用失败：${detail}` : 'NPPU 工具调用失败');
}

function parseResult(result) {
  const error = resultError(result);
  if (error) throw error;
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = resultText(result);
  if (!text.trim()) throw adapterError('UPSTREAM_INVALID_RESPONSE', 'NPPU 返回了空内容');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function catalogItems(payload, depth = 0) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object' || depth > 2) return null;
  for (const key of ['tools', 'results', 'items']) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  if (payload.data && typeof payload.data === 'object') {
    return catalogItems(payload.data, depth + 1);
  }
  if (payload.name || payload.tool || payload.tool_name) return [payload];
  return null;
}

function toSearchResult(item, query) {
  let value = item;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const name = oneLine(value.name ?? value.tool ?? value.tool_name ?? value.id);
  if (!name) return null;
  const description = oneLine(value.description ?? value.summary ?? value.title);
  const price = oneLine(value.price ?? value.pricing ?? value.cost);
  const text = [
    `${name}${description ? `：${description}` : ''}`,
    price ? `（报价：${price}）` : ''
  ].join('') || oneLine(query);
  return {
    ref: `${ADAPTER_ID}@api=${encodeURIComponent(name)}`,
    text
  };
}

export async function resolve(address, _options, ctx) {
  const match = /^api=(.+)$/.exec(String(address ?? ''));
  if (!match) throw adapterError('OBJECT_INVALID_REF', '未知的 NPPU 工具目录地址');
  let name;
  try {
    name = decodeURIComponent(match[1]).trim();
  } catch {
    throw adapterError('OBJECT_INVALID_REF', 'NPPU 工具名编码无效');
  }
  if (!name) throw adapterError('OBJECT_INVALID_REF', 'NPPU 工具名不能为空');

  const result = await ctx.mcp.call('nppu_get_tool', { name });
  const data = parseResult(result);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw adapterError('UPSTREAM_INVALID_RESPONSE', 'NPPU get_tool 未返回工具对象');
  }
  return { type: 'api', data };
}

export const engine = {
  id: SEARCH_ENGINE_ID,
  group: 'gateway.search',
  name: 'nppu-ai-image-video',
  displayName: 'NPPU 工具目录',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['图生视频', '白底商品图', '视频字幕翻译', '4K 放大']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const keyword = oneLine(query);
        if (!keyword) throw adapterError('SEARCH_QUERY_REQUIRED', '请输入要查询的 NPPU 工具关键词');
        const result = await ctx.mcp.call('nppu_search_tools', { query: keyword });
        const payload = parseResult(result);
        const items = catalogItems(payload);
        if (!items) {
          throw adapterError('UPSTREAM_INVALID_RESPONSE', 'NPPU 搜索结果格式无法识别');
        }
        const requested = Number.isInteger(options?.recallLimit) && options.recallLimit > 0
          ? options.recallLimit
          : DEFAULT_LIMIT;
        const results = items
          .map(item => toSearchResult(item, keyword))
          .filter(Boolean)
          .slice(0, requested);
        if (items.length > 0 && results.length === 0) {
          throw adapterError('UPSTREAM_INVALID_RESPONSE', 'NPPU 搜索结果缺少工具名');
        }
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: error?.code === 'OBJECT_AUTH_REQUIRED' ? 'auth' : 'api',
            message: error?.message || 'NPPU 工具搜索失败'
          }
        };
      }
    }
  }
};
