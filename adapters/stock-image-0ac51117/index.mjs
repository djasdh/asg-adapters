const ADAPTER = 'stock-image-0ac51117';
const SEARCH_ID = 'gateway.search:stock_image_0ac51117';
const MAX_QUERY = 200;
const MAX_PER_PAGE = 50;
const IMAGE_PROVIDERS = new Set(['default', 'pexels', 'unsplash', 'pixabay', 'freepik', 'stockvault', 'burst']);
const STOCK_PROVIDERS = new Set([...IMAGE_PROVIDERS, 'all']);
const STOCK_KEYS = new Set(['provider', 'query', 'orientation', 'per_page', 'page']);
const IMAGE_KEYS = new Set(['provider', 'query']);
const AUTH_RE = /api[_ -]?key|unauthori[sz]ed|forbidden|not configured|missing|credential|\b401\b|\b403\b/i;

function fail(message, code = 'OBJECT_INVALID_REF') {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function compact(values) {
  const out = {};
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && value !== '') out[key] = value;
  }
  return out;
}

function textParts(result) {
  if (!Array.isArray(result?.content)) return [];
  return result.content
    .filter(part => part?.type === 'text' && typeof part?.text === 'string')
    .map(part => part.text);
}

function asObject(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  return { result: value };
}

function decodeError(result) {
  const message = textParts(result).join(' ').trim() || '上游工具返回错误';
  const auth = AUTH_RE.test(message);
  fail(`读取失败：${message.slice(0, 300)}`, auth ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR');
}

function decode(result) {
  if (result?.isError) decodeError(result);
  const structured = result?.structuredContent;
  if (structured !== undefined && structured !== null) return asObject(structured);
  const text = textParts(result).join('\n').trim();
  if (!text) return {};
  try {
    return asObject(JSON.parse(text));
  } catch {
    return { text };
  }
}

async function call(ctx, tool, args) {
  const result = await ctx.mcp.call(tool, compact(args));
  return decode(result);
}

function readParams(address, type, allowed) {
  const prefix = `${type}=`;
  if (!address.startsWith(prefix)) fail('未知地址');
  const params = new URLSearchParams(address.slice(prefix.length));
  for (const key of params.keys()) {
    if (!allowed.has(key)) fail(`不支持的参数：${key}`);
  }
  return params;
}

function requiredQuery(params) {
  const query = (params.get('query') || '').trim();
  if (!query || query.length > MAX_QUERY) fail('query 参数缺失或过长');
  return query;
}

function providerOf(params, allowed) {
  const provider = (params.get('provider') || 'default').trim().toLowerCase();
  if (!allowed.has(provider)) fail('不支持的 provider');
  return provider;
}

function positiveInt(value, fallback, max, name) {
  if (value === null || value === '') return fallback;
  if (!/^\d+$/.test(value)) fail(`${name} 必须为正整数`);
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1 || number > max) fail(`${name} 超出范围`);
  return number;
}

function orientationOf(params) {
  const orientation = (params.get('orientation') || '').trim();
  if (!orientation) return undefined;
  if (!/^[A-Za-z0-9_-]{1,20}$/.test(orientation)) fail('orientation 格式无效');
  return orientation;
}

function parseStock(address) {
  const params = readParams(address, 'stock', STOCK_KEYS);
  const provider = providerOf(params, STOCK_PROVIDERS);
  const query = requiredQuery(params);
  const orientation = orientationOf(params);
  const all = provider === 'all';
  const perPage = positiveInt(params.get('per_page'), all ? 5 : 10, MAX_PER_PAGE, 'per_page');
  const page = positiveInt(params.get('page'), 1, 10000, 'page');
  if (all && page !== 1) fail('provider=all 不支持 page');
  return { provider, query, orientation, perPage, page };
}

function parseImage(address) {
  const params = readParams(address, 'image', IMAGE_KEYS);
  const provider = providerOf(params, IMAGE_PROVIDERS);
  const query = requiredQuery(params);
  return { provider, query };
}

function makeRef(type, entries) {
  const pairs = Object.entries(entries)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => `${key}=${encodeURIComponent(String(value))}`);
  return `${ADAPTER}@${type}=${pairs.join('&')}`;
}

function imageRef(provider, query) {
  return makeRef('image', { provider, query });
}

function stockRef(provider, query, options = {}) {
  return makeRef('stock', {
    provider,
    query,
    orientation: options.orientation,
    per_page: options.perPage,
    page: options.page,
  });
}

async function resolveStock(address, ctx) {
  const params = parseStock(address);
  if (params.provider === 'all') {
    const result = await call(ctx, 'search_all_images', {
      query: params.query,
      orientation: params.orientation,
      per_page: params.perPage,
    });
    return {
      type: 'stock',
      data: {
        provider: params.provider,
        query: params.query,
        orientation: params.orientation,
        per_page: params.perPage,
        page: 1,
        result,
      },
      links: {
        image: {
          ref: imageRef('default', params.query),
          text: '同查询的默认提供商最佳匹配图片',
        },
      },
    };
  }
  const result = await call(ctx, 'search_stock_images', {
    query: params.query,
    provider: params.provider,
    orientation: params.orientation,
    per_page: params.perPage,
    page: params.page,
  });
  return {
    type: 'stock',
    data: {
      provider: params.provider,
      query: params.query,
      orientation: params.orientation,
      per_page: params.perPage,
      page: params.page,
      result,
    },
    links: {
      image: {
        ref: imageRef(params.provider, params.query),
        text: '同查询的最佳匹配图片',
      },
    },
  };
}

async function resolveImage(address, ctx) {
  const params = parseImage(address);
  const result = await call(ctx, 'get_best_image', {
    query: params.query,
    provider: params.provider,
  });
  return {
    type: 'image',
    data: {
      provider: params.provider,
      query: params.query,
      result,
    },
    links: {
      stock: {
        ref: stockRef(params.provider, params.query, { perPage: 5, page: 1 }),
        text: '同查询的图库检索结果页',
      },
    },
  };
}

export async function resolve(address, options, ctx) {
  if (typeof address !== 'string') fail('地址必须为字符串');
  if (options?.signal?.aborted) fail('请求已取消', 'OBJECT_ABORTED');
  if (address.startsWith('stock=')) return resolveStock(address, ctx);
  if (address.startsWith('image=')) return resolveImage(address, ctx);
  fail('未知地址');
}

function normalizeSearchQuery(query) {
  const value = typeof query === 'string' ? query.trim() : '';
  if (!value || value.length > MAX_QUERY) fail('查询关键词缺失或过长');
  return value;
}

function recallOf(options) {
  const raw = options && options.recallLimit;
  if (raw === undefined || raw === null) return 5;
  const number = Number(raw);
  if (!Number.isFinite(number) || number < 1) return 5;
  return Math.min(MAX_PER_PAGE, Math.floor(number));
}

function errorKind(error) {
  return error && error.code === 'OBJECT_AUTH_REQUIRED' ? 'auth' : 'api';
}

export const engine = {
  id: SEARCH_ID,
  group: 'gateway.search',
  name: 'stock_image_0ac51117',
  displayName: '图库图片检索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['mountains landscape', 'coffee shop'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const normalized = normalizeSearchQuery(query);
        const perPage = recallOf(options);
        const result = await call(ctx, 'search_all_images', {
          query: normalized,
          per_page: perPage,
        });
        let text = JSON.stringify(result);
        if (text.length > 3000) text = `${text.slice(0, 2997)}...`;
        const ref = stockRef('all', normalized, { perPage, page: 1 });
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: [{ ref, text }],
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: errorKind(error),
            message: String(error?.message || error).slice(0, 300),
          },
        };
      }
    },
  },
};
