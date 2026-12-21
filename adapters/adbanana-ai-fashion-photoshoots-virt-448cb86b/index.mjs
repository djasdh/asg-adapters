const ADAPTER_ID = 'adbanana-ai-fashion-photoshoots-virt-448cb86b';
const REF_PREFIX = `${ADAPTER_ID}@`;

const TOOLS = Object.freeze({
  products: 'list_products',
  images: 'get_generated_pictures',
  videos: 'list_films'
});

const IMAGE_KEYS = ['images', 'pictures', 'assets', 'generated_pictures'];
const VIDEO_KEYS = ['films', 'videos'];

function codedError(code, message) {
  return Object.assign(new Error(message), { code });
}

function invalidRef() {
  return codedError('OBJECT_INVALID_REF', '未知或不完整的地址');
}

function shapeError(tool) {
  return codedError('UPSTREAM_ERROR', `${tool} 返回了无法识别的数据结构`);
}

function contentText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  const block = result.content.find(
    (item) => item && item.type === 'text' && typeof item.text === 'string'
  );
  return block ? block.text : '';
}

function isAuthMessage(message) {
  return /oauth|unauthori[sz]ed|forbidden|authenticat|api[ _-]?key|access[ _-]?token|sign[ _-]?in|\b401\b|\b403\b/i.test(message);
}

function errorFromResult(tool, result) {
  const message = contentText(result).trim() || `${tool} 调用失败`;
  const clipped = message.slice(0, 500);
  const code = isAuthMessage(message) ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR';
  return codedError(code, clipped);
}

function decodeResult(result, tool) {
  if (result && result.isError) throw errorFromResult(tool, result);

  if (result && result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }

  const text = contentText(result).trim();
  if (!text) throw codedError('UPSTREAM_ERROR', `${tool} 返回空响应`);

  try {
    return JSON.parse(text);
  } catch {
    throw codedError('UPSTREAM_ERROR', `${tool} 返回了非 JSON 内容`);
  }
}

async function callTool(ctx, tool, args) {
  const result = await ctx.mcp.call(tool, args);
  return decodeResult(result, tool);
}

function hasArray(value, keys) {
  if (!value || typeof value !== 'object') return null;
  if (Array.isArray(value)) return value;

  const names = [...keys, 'items', 'results'];
  for (const name of names) {
    if (Array.isArray(value[name])) return value[name];
  }
  return null;
}

function listFrom(data, keys) {
  const containers = [data, data && data.data, data && data.result];
  for (const container of containers) {
    const found = hasArray(container, keys);
    if (found) return found;
  }
  return null;
}

function normalizeProduct(raw) {
  if (!raw || typeof raw !== 'object') return null;

  const candidate = raw.id ?? raw.product_id ?? raw.productId;
  if (candidate === undefined || candidate === null) return null;

  const id = String(candidate).trim();
  if (!id) return null;

  return { ...raw, id };
}

function readProductEntry(raw) {
  return normalizeProduct(raw);
}

function productRef(id) {
  return `${REF_PREFIX}product=${encodeURIComponent(id)}`;
}

function productTitle(product) {
  return product.title ?? product.name ?? product.id;
}

function cleanEntries(raw) {
  return raw.filter((entry) => entry && typeof entry === 'object');
}

async function loadProducts(ctx) {
  const data = await callTool(ctx, TOOLS.products, {});
  const raw = listFrom(data, ['products']);
  if (!raw) throw shapeError(TOOLS.products);

  const products = [];
  for (const item of raw) {
    const product = readProductEntry(item);
    if (product) products.push(product);
  }

  if (raw.length > 0 && products.length === 0) {
    throw shapeError(TOOLS.products);
  }
  return products;
}

async function loadRawEntries(ctx, tool, keys) {
  const data = await callTool(ctx, tool, {});
  const raw = listFrom(data, keys);
  if (!raw) throw shapeError(tool);
  return cleanEntries(raw);
}

function pageObject(type, items) {
  return { type, data: { items, count: items.length } };
}

async function readProductPage(ctx) {
  return pageObject('product', await loadProducts(ctx));
}

async function readProduct(id, ctx) {
  const products = await loadProducts(ctx);
  const product = products.find((item) => item.id === id);
  if (!product) {
    throw codedError('OBJECT_NOT_FOUND', `未在当前商品列表中找到商品 ${id}`);
  }
  return { type: 'product', data: product };
}

async function readImagePage(ctx) {
  const items = await loadRawEntries(ctx, TOOLS.images, IMAGE_KEYS);
  return pageObject('image', items);
}

async function readVideoPage(ctx) {
  const items = await loadRawEntries(ctx, TOOLS.videos, VIDEO_KEYS);
  return pageObject('video', items);
}

function parseAddress(address) {
  if (address === 'image' || address === 'video') {
    return { type: address, id: null };
  }

  const match = /^product(?:=(.*))?$/.exec(String(address ?? ''));
  if (!match) throw invalidRef();
  if (match[1] === undefined) return { type: 'product', id: null };

  let id;
  try {
    id = decodeURIComponent(match[1]);
  } catch {
    throw invalidRef();
  }

  if (!id.trim()) throw invalidRef();
  return { type: 'product', id: id.trim() };
}

export async function resolve(address, options, ctx) {
  const target = parseAddress(address);

  if (target.type === 'product') {
    return target.id === null ? readProductPage(ctx) : readProduct(target.id, ctx);
  }
  if (target.type === 'image') return readImagePage(ctx);
  if (target.type === 'video') return readVideoPage(ctx);

  throw invalidRef();
}

function tokensOf(query) {
  return String(query ?? '')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 8);
}

function productMatches(product, tokens) {
  const haystack = `${product.title ?? ''} ${product.name ?? ''} ${product.id}`.toLowerCase();
  return tokens.every((token) => haystack.includes(token));
}

function singleLine(value, maxLength) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

function recallLimitOf(options) {
  const value = Number(options && options.recallLimit);
  if (!Number.isFinite(value) || value <= 0) return 10;
  return Math.min(50, Math.floor(value));
}

function searchFailure(started, error) {
  return {
    ok: false,
    latencyMs: Math.max(1, Date.now() - started),
    error: {
      kind: 'api',
      message: singleLine(error && error.message ? error.message : String(error), 500) || '搜索失败'
    }
  };
}

export const engine = {
  id: 'gateway.search:adbanana',
  group: 'gateway.search',
  name: 'adbanana',
  displayName: 'AdBanana 商品搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['kurta', 'saree', 'lehenga']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const tokens = tokensOf(query);
        if (tokens.length === 0) {
          throw new Error('查询不能为空');
        }

        const products = await loadProducts(ctx);
        const limit = recallLimitOf(options);
        const hits = products
          .filter((product) => productMatches(product, tokens))
          .slice(0, limit);

        const results = hits.map((product) => ({
          ref: productRef(product.id),
          text: singleLine(
            product.title ? `${product.title} (${product.id})` : product.id,
            400
          )
        }));

        return {
          ok: true,
          latencyMs: Math.max(1, Date.now() - started),
          results
        };
      } catch (error) {
        return searchFailure(started, error);
      }
    }
  }
};
