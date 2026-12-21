const ADAPTER_ID = 'taobao-tmall-c054536d';
const SEARCH_SOURCE = 'taobao_tmall_search_c054536d';
const DETAIL_SOURCE = 'taobao_tmall_detail_c054536d';

function codedError(code, message) {
  return Object.assign(new Error(message), { code });
}

function pick(obj, keys) {
  if (!obj || typeof obj !== 'object') return undefined;
  for (const key of keys) {
    const value = obj[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function textOf(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function parseJson(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw);
    if (fence) {
      try {
        return JSON.parse(fence[1].trim());
      } catch {
        return null;
      }
    }
    const start = raw.search(/[\[{]/);
    const end = Math.max(raw.lastIndexOf('}'), raw.lastIndexOf(']'));
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(raw.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

function upstreamError(message) {
  const clean = String(message || '上游 MCP 工具返回错误').replace(/\s+/g, ' ').slice(0, 500);
  if (/auth|unauthor|forbidden|token|credential|sign in|401|403|login/i.test(clean)) {
    return codedError('OBJECT_AUTH_REQUIRED', clean);
  }
  return codedError('UPSTREAM_ERROR', clean);
}

async function callSource(ctx, source, args, signal) {
  const result = await ctx.mcp.call(source, args, signal ? { signal } : undefined);
  if (result?.isError) throw upstreamError(textOf(result));
  if (result?.structuredContent !== undefined && result?.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = textOf(result);
  return parseJson(text) ?? text;
}

function rowsFrom(data, depth = 0) {
  if (Array.isArray(data)) return data.filter((row) => row && typeof row === 'object');
  if (!data || typeof data !== 'object' || depth > 4) return [];
  const keys = ['items', 'results', 'products', 'rows', 'data', 'output', 'datasetItems', 'records'];
  for (const key of keys) {
    const value = data[key];
    if (Array.isArray(value)) return value.filter((row) => row && typeof row === 'object');
    if (value && typeof value === 'object') {
      const nested = rowsFrom(value, depth + 1);
      if (nested.length) return nested;
    }
  }
  return [];
}

function productFrom(data, wantedId) {
  const rows = rowsFrom(data);
  if (rows.length) return rows.find((row) => idOf(row) === wantedId) || rows[0];
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    for (const key of ['product', 'item', 'result', 'data']) {
      const value = data[key];
      if (value && typeof value === 'object' && !Array.isArray(value)) return value;
    }
    if (idOf(data) || pick(data, ['title', 'name', 'itemTitle', 'productName'])) return data;
  }
  return null;
}

function idOf(row) {
  const value = pick(row, ['itemId', 'item_id', 'productId', 'product_id', 'goodsId', 'goods_id', 'nid', 'id']);
  if (value === undefined || value === null) return '';
  return String(value).trim();
}

function platformOf(row, fallback) {
  const label = String(pick(row, ['platform', 'source', 'site', 'marketplace']) || '').toLowerCase();
  if (label.includes('tmall') || label.includes('天猫')) return 'tmall';
  if (label.includes('taobao') || label.includes('淘宝')) return 'taobao';
  const url = String(pick(row, ['url', 'itemUrl', 'detailUrl', 'link', 'item_url', 'productUrl']) || '');
  if (url.includes('tmall.')) return 'tmall';
  if (url.includes('taobao.')) return 'taobao';
  return fallback || 'taobao';
}

function buildUrl(platform, id) {
  return platform === 'tmall'
    ? `https://detail.tmall.com/item.htm?id=${id}`
    : `https://item.taobao.com/item.htm?id=${id}`;
}

function productRef(platform, id) {
  return `${ADAPTER_ID}@product=${platform}:${id}`;
}

function productView(row, platform, id) {
  const view = { ...row };
  const resolvedPlatform = platformOf(row, platform);
  view.platform = resolvedPlatform;
  view.itemId = idOf(row) || id;
  if (!pick(row, ['url', 'itemUrl', 'detailUrl', 'link', 'item_url', 'productUrl'])) {
    view.url = buildUrl(resolvedPlatform, view.itemId);
  }
  return view;
}

function displayValue(value) {
  if (value && typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function searchText(row, platform) {
  const title = String(pick(row, ['title', 'name', 'itemTitle', 'subject', 'productName']) || '未命名商品').replace(/\s+/g, ' ').trim();
  const parts = [platform === 'tmall' ? '天猫' : '淘宝', title];
  const price = pick(row, ['price', 'priceText', 'currentPrice', 'promotionPrice', 'priceRange', 'price_range']);
  const shop = pick(row, ['shopName', 'sellerName', 'shop_name', 'seller_name', 'nick']);
  const sales = pick(row, ['sales', 'sold', 'volume', 'salesCount', 'sales_count']);
  if (price !== undefined) parts.push(`价格 ${displayValue(price)}`);
  if (shop !== undefined) parts.push(`店铺 ${displayValue(shop)}`);
  if (sales !== undefined) parts.push(`销量 ${displayValue(sales)}`);
  return parts.join(' · ').replace(/\s+/g, ' ');
}

async function runSearch(query, options, ctx) {
  const started = Date.now();
  const keyword = String(query ?? '').trim();
  if (!keyword) {
    return { ok: false, latencyMs: 0, error: { kind: 'api', message: '搜索关键词不能为空' } };
  }
  const limit = Math.max(1, Math.min(Number(options?.recallLimit) || 20, 50));
  try {
    const data = await callSource(ctx, SEARCH_SOURCE, { keyword, maxItems: limit }, options?.signal);
    const results = [];
    for (const row of rowsFrom(data)) {
      const id = idOf(row);
      if (!/^[A-Za-z0-9_-]+$/.test(id)) continue;
      const platform = platformOf(row);
      results.push({ ref: productRef(platform, id), text: searchText(row, platform) });
    }
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: String(error?.message || error).replace(/\s+/g, ' ').slice(0, 500) }
    };
  }
}

export async function resolve(address, { signal } = {}, ctx) {
  const match = /^product=(?:(taobao|tmall):)?([A-Za-z0-9_-]+)$/i.exec(String(address ?? ''));
  if (!match) throw codedError('OBJECT_INVALID_REF', `无效的商品地址：${address}`);
  const platform = (match[1] || 'taobao').toLowerCase();
  const id = match[2];
  let data;
  try {
    data = await callSource(ctx, DETAIL_SOURCE, { url: buildUrl(platform, id), includeReviews: true }, signal);
  } catch (error) {
    if (/not found|不存在|已下架|删除/i.test(String(error?.message || ''))) {
      throw codedError('OBJECT_NOT_FOUND', error.message);
    }
    throw error;
  }
  const row = productFrom(data, id);
  if (!row) throw codedError('OBJECT_NOT_FOUND', `未读取到商品 ${platform}:${id}`);
  return { type: 'product', data: productView(row, platform, id) };
}

export const engine = {
  id: 'gateway.search:taobao-tmall-c054536d',
  group: 'gateway.search',
  name: 'taobao-tmall-c054536d',
  displayName: '淘宝天猫商品搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['机械键盘', '无线耳机', '天猫 防晒霜']
    }
  ],
  runtime: {
    kind: 'search',
    search(query, options, ctx) {
      return runSearch(query, options, ctx);
    }
  }
};
