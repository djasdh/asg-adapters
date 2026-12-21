const ADAPTER_ID = 'good-nature-vibe-catalog-dec066b6';
const ENGINE_ID = `gateway.search:${ADAPTER_ID}`;
const STORES = new Set(['nl', 'en', 'fr', 'es', 'de']);
const SRC = {
  catalogSearch: 'gnvcat_catalog_search',
  product: 'gnvcat_product',
  knowledgeSearch: 'gnvcat_knowledge_search',
  knowledge: 'gnvcat_knowledge',
  profile: 'gnvcat_profile',
  contact: 'gnvcat_contact'
};
const PRODUCT_BASE_KEYS = [
  'sku', 'name', 'price_cents', 'price_max_cents', 'currency', 'availability',
  'store', 'product_type', 'path', 'description_text', 'categories', 'brand',
  'image', 'as_of', 'source'
];
const PRODUCT_DETAIL_KEYS = ['choices', 'text', 'text_source', 'untrusted'];
const CATALOG_KEYS = ['products', 'as_of', 'source'];
const VALIDATORS = {
  store: (value) => STORES.has(value),
  query: () => true,
  sku: (value) => value.trim().length > 0,
  id: (value) => /^\d+$/.test(value),
  type: (value) => value === 'CMSPage' || value === 'BlogPost',
  view: (value) => value === 'default'
};

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasKeys(value, keys) {
  return isObject(value) && keys.every((key) => Object.hasOwn(value, key));
}

function str(value) {
  return typeof value === 'string' ? value : '';
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function textContent(result) {
  if (!Array.isArray(result?.content)) return '';
  const part = result.content.find((item) => item?.type === 'text' && typeof item.text === 'string');
  return part ? part.text : '';
}

function stringField(value, key) {
  return isObject(value) && typeof value[key] === 'string' ? value[key] : '';
}

function errorInfo(result) {
  const text = textContent(result) || '上游调用失败';
  const parsed = parseJson(text);
  return {
    raw: stringField(parsed, 'code'),
    message: stringField(parsed, 'message') || text
  };
}

function classifyUpstream(raw, message) {
  const text = `${raw} ${message}`;
  if (/auth|unauthor|401|403/i.test(text)) return 'OBJECT_AUTH_REQUIRED';
  if (/not.?found|unknown|niet gevonden|404/i.test(text)) return 'OBJECT_NOT_FOUND';
  return 'OBJECT_UPSTREAM';
}

function upstreamError(result) {
  const info = errorInfo(result);
  return fail(classifyUpstream(info.raw, info.message), info.message.slice(0, 300));
}

function unwrap(result) {
  if (result?.isError) throw upstreamError(result);
  const structured = result?.structuredContent;
  if (isObject(structured)) return structured;
  const parsed = parseJson(textContent(result));
  if (isObject(parsed)) return parsed;
  throw fail('OBJECT_UPSTREAM', '上游返回不是 JSON 对象');
}

async function callTool(ctx, name, args) {
  try {
    return await ctx.mcp.call(name, args);
  } catch (error) {
    throw fail('OBJECT_UPSTREAM', error?.message || '上游 MCP 调用失败');
  }
}

function skuOk(product) {
  return typeof product?.sku === 'string' && product.sku.trim().length > 0;
}

function baseProductOk(product) {
  return hasKeys(product, PRODUCT_BASE_KEYS) &&
    skuOk(product) &&
    typeof product.as_of === 'string' &&
    typeof product.source === 'string' &&
    Number.isInteger(product.price_cents) &&
    Array.isArray(product.categories);
}

function detailOk(product) {
  return hasKeys(product, PRODUCT_DETAIL_KEYS) &&
    Array.isArray(product.choices) &&
    typeof product.text === 'string';
}

function validateProduct(product, detail) {
  if (!baseProductOk(product) || (detail && !detailOk(product))) {
    throw fail('OBJECT_UPSTREAM', '上游商品响应格式不符');
  }
  return product;
}

function catalogShapeOk(data) {
  return hasKeys(data, CATALOG_KEYS) &&
    Array.isArray(data.products) &&
    typeof data.as_of === 'string' &&
    typeof data.source === 'string';
}

function validateCatalog(data) {
  if (!catalogShapeOk(data)) throw fail('OBJECT_UPSTREAM', '上游目录响应格式不符');
  for (const product of data.products) {
    if (!baseProductOk(product)) throw fail('OBJECT_UPSTREAM', '上游目录条目格式不符');
  }
  return data;
}

function parseParams(address, allowed) {
  if (!address) throw fail('OBJECT_INVALID_REF', '地址参数为空');
  const out = {};
  for (const [key, value] of new URLSearchParams(address)) {
    const valid = allowed.includes(key) && !Object.hasOwn(out, key) && VALIDATORS[key]?.(value);
    if (!valid) throw fail('OBJECT_INVALID_REF', `无效或重复的地址参数: ${key}`);
    out[key] = value;
  }
  return out;
}

function storeOf(params) {
  return params.store || 'nl';
}

function catalogSearchArgs(params, store) {
  if (params.query === undefined) return { store };
  return { store, query: params.query };
}

function knowledgeSearchArgs(params, store) {
  const args = { store };
  if (params.query !== undefined) args.query = params.query;
  if (params.type !== undefined) args.type = params.type;
  return args;
}

async function fetchProduct(store, sku, ctx) {
  const result = await callTool(ctx, SRC.product, { store, sku });
  const product = validateProduct(unwrap(result), true);
  return {
    type: 'product',
    data: {
      store,
      products: [product],
      as_of: product.as_of,
      source: product.source
    },
    links: {
      catalog: {
        ref: `product@store=${store}`,
        text: '商品目录'
      }
    }
  };
}

async function resolveProduct(address, ctx) {
  const params = parseParams(address, ['store', 'sku', 'query']);
  const store = storeOf(params);
  if (params.sku !== undefined && params.query !== undefined) {
    throw fail('OBJECT_INVALID_REF', 'sku 与 query 不能同时使用');
  }
  if (params.sku !== undefined) return fetchProduct(store, params.sku, ctx);
  const result = await callTool(ctx, SRC.catalogSearch, catalogSearchArgs(params, store));
  const data = validateCatalog(unwrap(result));
  return {
    type: 'product',
    data: {
      store,
      products: data.products,
      as_of: data.as_of,
      source: data.source
    }
  };
}

async function fetchKnowledge(store, id, ctx) {
  const data = unwrap(await callTool(ctx, SRC.knowledge, { store, id }));
  return {
    type: 'knowledge',
    data,
    links: {
      list: {
        ref: `knowledge@store=${store}`,
        text: '页面与博客列表'
      }
    }
  };
}

async function resolveKnowledge(address, ctx) {
  const params = parseParams(address, ['store', 'query', 'type', 'id']);
  const store = storeOf(params);
  if (params.id !== undefined && (params.query !== undefined || params.type !== undefined)) {
    throw fail('OBJECT_INVALID_REF', 'id 不能与 query 或 type 同时使用');
  }
  if (params.id !== undefined) return fetchKnowledge(store, params.id, ctx);
  const args = knowledgeSearchArgs(params, store);
  const data = unwrap(await callTool(ctx, SRC.knowledgeSearch, args));
  return { type: 'knowledge', data };
}

async function resolveFixed(address, ctx, type, source) {
  const params = parseParams(address, ['view']);
  if (params.view !== 'default') throw fail('OBJECT_INVALID_REF', '仅支持 view=default');
  const data = unwrap(await callTool(ctx, source, {}));
  return { type, data };
}

const RESOLVERS = {
  product: resolveProduct,
  knowledge: resolveKnowledge,
  profile: (address, ctx) => resolveFixed(address, ctx, 'profile', SRC.profile),
  contact: (address, ctx) => resolveFixed(address, ctx, 'contact', SRC.contact)
};

export async function resolve(address, _options, ctx) {
  const at = typeof address === 'string' ? address.indexOf('@') : -1;
  const resolver = at > 0 ? RESOLVERS[address.slice(0, at)] : undefined;
  if (!resolver) throw fail('OBJECT_INVALID_REF', '地址格式或对象类型无效');
  return resolver(address.slice(at + 1), ctx);
}

function oneLine(parts) {
  return parts.filter(Boolean).join(' · ').replace(/\s+/g, ' ').trim();
}

function priceText(cents, currency) {
  if (!Number.isFinite(cents)) return '';
  return `${(cents / 100).toFixed(2)} ${str(currency) || 'EUR'}`;
}

function resultText(product) {
  return oneLine([
    str(product.name) || product.sku,
    priceText(product.price_cents, product.currency),
    str(product.availability),
    str(product.description_text)
  ]);
}

function productRef(sku) {
  return `product@store=nl&sku=${encodeURIComponent(sku)}`;
}

function queryArgs(query) {
  const text = typeof query === 'string' ? query.trim() : '';
  return text ? { store: 'nl', query: text } : { store: 'nl' };
}

function searchLimit(options, total) {
  const requested = options?.recallLimit;
  if (!Number.isInteger(requested) || requested <= 0) return total;
  return Math.min(requested, total);
}

async function runSearch(query, options, ctx) {
  const result = await callTool(ctx, SRC.catalogSearch, queryArgs(query));
  const data = validateCatalog(unwrap(result));
  const limit = searchLimit(options, data.products.length);
  return data.products.slice(0, limit).map((product) => ({
    ref: productRef(product.sku),
    text: resultText(product)
  }));
}

export const engine = {
  id: ENGINE_ID,
  group: 'gateway.search',
  name: 'good-nature-vibe-catalog-dec066b6',
  displayName: 'Good Nature Vibe 商品目录',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['thee', 'vitamins', 'skin care']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const results = await runSearch(query, options, ctx);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: 'api',
            message: error?.message || '商品目录搜索失败'
          }
        };
      }
    }
  }
};
