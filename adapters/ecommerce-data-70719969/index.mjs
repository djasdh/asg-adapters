const ADAPTER = 'ecommerce-data-70719969';
const META_SEARCH = 'ecommerce_api_search';
const META_DESCRIBE = 'ecommerce_api_describe';
const META_CALL = 'ecommerce_api_call';

const PRODUCT_REF = /^product=amazon:([A-Z0-9]{10})(?::([A-Z]{2}))?$/i;
const TRANSCRIPT_REF = /^transcript=([A-Za-z0-9_-]{11})$/;
const API_REF = /^api=([^\s]+)$/;
const WRITE_HINT = /create|update|delete|remove|generate|publish|upload|submit|write|edit/i;

const ID_KEYS = ['tool_name', 'tool', 'name', 'endpoint', 'endpoint_id', 'tool_id'];
const ARG_KEYS = ['arguments', 'params', 'input', 'args', 'request'];
const LIST_KEYS = ['results', 'tools', 'endpoints', 'items', 'apis', 'matches', 'data'];

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function oneLine(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

function ref(type, value) {
  return `${ADAPTER}@${type}=${value}`;
}

function messageOf(result) {
  if (typeof result?.message === 'string' && result.message) return result.message;
  const parts = Array.isArray(result?.content) ? result.content : [];
  const text = parts.map((part) => (typeof part?.text === 'string' ? part.text : '')).join(' ').trim();
  return text || '上游工具返回错误';
}

function upstreamFailure(result) {
  const message = messageOf(result);
  const auth = /unauthori[sz]ed|401|oauth|authentication|access token|api key/i.test(message);
  const error = new Error(`上游读取失败：${oneLine(message)}`);
  if (auth) error.code = 'OBJECT_AUTH_REQUIRED';
  return error;
}

function parseContent(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  const text = parts.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('\n').trim();
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function mcpJson(ctx, signal, tool, args) {
  const result = await ctx.mcp.call(tool, args, { signal });
  if (result?.isError) throw upstreamFailure(result);
  const data = result?.structuredContent ?? parseContent(result);
  if (data === undefined) throw new Error(`上游工具 ${tool} 返回空结果`);
  return data;
}

function isSchemaError(error) {
  const pattern = /invalid (?:argument|param|request|tool|input)|missing|required|unknown (?:argument|param|field|tool)|unexpected|unrecognized|validation|schema|no such tool|tool.*not found/i;
  return pattern.test(error?.message ?? '');
}

async function callMeta(ctx, signal, tool, variants) {
  let lastError;
  for (const args of variants) {
    try {
      return await mcpJson(ctx, signal, tool, args);
    } catch (error) {
      if (!isSchemaError(error)) throw error;
      lastError = error;
    }
  }
  throw lastError ?? new Error(`无法调用上游工具 ${tool}`);
}

function searchVariants(query, limit) {
  return [
    { query, limit },
    { query, top_k: limit },
    { query },
    { q: query, limit }
  ];
}

function describeVariants(id) {
  return ID_KEYS.map((key) => ({ [key]: id }));
}

function callVariants(id, args) {
  const variants = [];
  for (const nameKey of ID_KEYS) {
    for (const argKey of ARG_KEYS) {
      variants.push({ [nameKey]: id, [argKey]: args });
    }
  }
  return variants;
}

function firstString(value, keys) {
  if (!isObject(value)) return undefined;
  for (const key of keys) {
    const item = value[key];
    if (typeof item === 'string' && item.trim()) return item.trim();
  }
  return undefined;
}

function listFrom(data) {
  if (Array.isArray(data)) return data;
  if (!isObject(data)) return [];
  for (const key of LIST_KEYS) {
    if (Array.isArray(data[key])) return data[key];
  }
  return [];
}

function itemId(item) {
  if (typeof item === 'string') return item.trim() || undefined;
  const id = firstString(item, ['tool_name', 'tool', 'id', 'endpoint', 'slug', 'name']);
  return id && !/\s/.test(id) ? id : undefined;
}

function itemText(item) {
  if (typeof item === 'string') return oneLine(item);
  const title = firstString(item, ['title', 'name', 'tool_name', 'tool', 'endpoint', 'id']) ?? 'API 端点';
  const description = firstString(item, ['description', 'summary', 'snippet', 'when_to_use']) ?? '';
  return oneLine(description ? `${title} — ${description}` : title);
}

function searchLimit(options) {
  const value = Number(options?.recallLimit) || 10;
  return Math.max(1, Math.min(value, 20));
}

function collectSearchResults(data, limit) {
  const seen = new Set();
  const results = [];
  for (const item of listFrom(data)) {
    const id = itemId(item);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    results.push({ ref: ref('api', id), text: itemText(item) });
    if (results.length >= limit) break;
  }
  return results;
}

async function searchApis(query, options, ctx) {
  const text = String(query ?? '').trim();
  if (!text) throw new Error('搜索关键词不能为空');
  const limit = searchLimit(options);
  const data = await callMeta(ctx, options?.signal, META_SEARCH, searchVariants(text, limit));
  const results = collectSearchResults(data, limit);
  if (results.length === 0) throw new Error('上游未返回匹配的 API 端点');
  return results;
}

function pickEndpointId(items, prefer) {
  let fallback;
  for (const item of items) {
    const id = itemId(item);
    if (!id || WRITE_HINT.test(id)) continue;
    if (prefer.test(id)) return id;
    fallback ??= id;
  }
  return fallback;
}

async function discoverEndpoint(ctx, signal, query, prefer) {
  const data = await callMeta(ctx, signal, META_SEARCH, searchVariants(query, 5));
  const id = pickEndpointId(listFrom(data), prefer);
  if (!id) throw fail('OBJECT_NOT_FOUND', `未找到匹配的上游端点：${query}`);
  return id;
}

async function describeEndpoint(ctx, signal, id) {
  const data = await callMeta(ctx, signal, META_DESCRIBE, describeVariants(id));
  const description = Array.isArray(data) ? data[0] : data;
  if (description === undefined || description === null) {
    throw fail('OBJECT_NOT_FOUND', `上游端点不存在：${id}`);
  }
  return description;
}

function schemaOf(description) {
  const holders = [
    description,
    description?.input,
    description?.tool,
    description?.endpoint,
    description?.definition,
    description?.details,
    description?.data
  ];
  const keys = ['inputSchema', 'input_schema', 'schema', 'parameters', 'request_schema'];
  for (const holder of holders) {
    if (!isObject(holder)) continue;
    for (const key of keys) {
      if (isObject(holder[key])) return holder[key];
    }
  }
  return undefined;
}

function productArgs(schema, asin, market) {
  const properties = schema?.properties;
  if (!isObject(properties)) return { asin, marketplace: market };
  const args = {};
  for (const key of Object.keys(properties)) {
    if (/^(asin|product_id|productId|id)$/i.test(key)) args[key] = asin;
    else if (/^(marketplace|market|country|country_code|region)$/i.test(key)) args[key] = market;
  }
  return Object.keys(args).length ? args : { asin };
}

function transcriptArgs(schema, videoId) {
  const properties = schema?.properties;
  if (!isObject(properties)) return { video_id: videoId };
  const args = {};
  for (const key of Object.keys(properties)) {
    if (/^(video_id|videoId|youtube_video_id|id)$/i.test(key)) args[key] = videoId;
    else if (/^(url|video_url|youtube_url)$/i.test(key)) {
      args[key] = `https://www.youtube.com/watch?v=${videoId}`;
    }
  }
  return Object.keys(args).length ? args : { video_id: videoId };
}

async function callEndpoint(ctx, signal, id, args) {
  const data = await callMeta(ctx, signal, META_CALL, callVariants(id, args));
  if (isObject(data) && typeof data.error === 'string') {
    throw new Error(`上游端点执行失败：${oneLine(data.error)}`);
  }
  return data;
}

function asObject(data) {
  return isObject(data) ? data : { result: data };
}

async function resolveApi(id, ctx, signal) {
  const description = await describeEndpoint(ctx, signal, id);
  const data = isObject(description) ? { id, ...description } : { id, description: String(description) };
  return { type: 'api', data };
}

async function resolveProduct(match, ctx, signal) {
  const asin = match[1].toUpperCase();
  const market = (match[2] || 'US').toUpperCase();
  const endpoint = await discoverEndpoint(
    ctx,
    signal,
    'Amazon get product details by ASIN product information',
    /product|item|detail|asin/i
  );
  const description = await describeEndpoint(ctx, signal, endpoint);
  const args = productArgs(schemaOf(description), asin, market);
  const data = await callEndpoint(ctx, signal, endpoint, args);
  return { type: 'product', data: asObject(data) };
}

async function resolveTranscript(match, ctx, signal) {
  const videoId = match[1];
  const endpoint = await discoverEndpoint(
    ctx,
    signal,
    'YouTube video transcript captions by video ID',
    /transcript|caption|subtitle/i
  );
  const description = await describeEndpoint(ctx, signal, endpoint);
  const args = transcriptArgs(schemaOf(description), videoId);
  const data = await callEndpoint(ctx, signal, endpoint, args);
  return { type: 'transcript', data: asObject(data) };
}

export async function resolve(address, { signal } = {}, ctx) {
  const text = String(address ?? '').trim();
  const product = PRODUCT_REF.exec(text);
  if (product) return resolveProduct(product, ctx, signal);
  const transcript = TRANSCRIPT_REF.exec(text);
  if (transcript) return resolveTranscript(transcript, ctx, signal);
  const api = API_REF.exec(text);
  if (api) return resolveApi(api[1], ctx, signal);
  throw fail('OBJECT_INVALID_REF', `无法识别的地址：${text}`);
}

export const engine = {
  id: 'gateway.search:ecommerce-data-70719969',
  group: 'gateway.search',
  name: ADAPTER,
  displayName: 'Ecommerce Data API 接口检索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'Amazon 按 ASIN 查询商品详情',
        'YouTube 视频字幕接口',
        '按关键词搜索 Amazon 商品'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const results = await searchApis(query, options, ctx);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: oneLine(error?.message || '未知错误') }
        };
      }
    }
  }
};
