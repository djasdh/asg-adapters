const ADAPTER = 'screenfire-626df305';
const OVERVIEW_REF = `${ADAPTER}@overview=current`;
const MENU_REF = `${ADAPTER}@menu=all`;
const TOOL_OVERVIEW = 'screenfire_get_overview';
const TOOL_MENU = 'screenfire_read_menu';

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function responseText(response) {
  const content = Array.isArray(response?.content) ? response.content : [];
  const block = content.find((entry) => entry && entry.type === 'text' && typeof entry.text === 'string');
  return block ? block.text : '';
}

function upstreamError(message) {
  const detail = message || '上游工具报错';
  if (/oauth|unauthor|401|not signed|sign[ -]?in|token/i.test(detail)) {
    return fail(`需要 ScreenFire 授权：${detail}`, 'OBJECT_AUTH_REQUIRED');
  }
  return fail(`ScreenFire 读取失败：${detail}`);
}

async function callTool(ctx, name, args = {}) {
  const response = await ctx.mcp.call(name, args);
  if (!response) throw fail('ScreenFire 未返回响应');
  if (response.isError) throw upstreamError(responseText(response));
  if (response.structuredContent != null) return response.structuredContent;
  const text = responseText(response);
  if (!text) throw fail('ScreenFire 响应缺少内容');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('ScreenFire 响应不是有效 JSON');
  }
}

function requireObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw fail(`${label} 响应格式异常`);
  }
  return value;
}

function menuCategories(data) {
  if (Array.isArray(data?.categories)) return data.categories;
  if (Array.isArray(data?.menu)) return data.menu;
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.items)) return [{ name: '', items: data.items }];
  return [];
}

function categoryItems(category) {
  if (Array.isArray(category)) return category;
  if (Array.isArray(category?.items)) return category.items;
  if (Array.isArray(category?.products)) return category.products;
  return [];
}

function collectProducts(data) {
  const products = [];
  for (const category of menuCategories(data)) {
    const categoryName = typeof category === 'string'
      ? category
      : (category?.name ?? category?.title ?? category?.category ?? '');
    for (const item of categoryItems(category)) {
      if (item && typeof item === 'object') {
        products.push({ category: item.category ?? categoryName, item });
      }
    }
  }
  return products;
}

function itemName(item) {
  const name = item?.name ?? item?.title ?? item?.label;
  return typeof name === 'string' ? name : '';
}

function displayValue(value) {
  if (value == null) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

function formatItem(item, category) {
  const name = itemName(item) || '未命名商品';
  const price = displayValue(item.price ?? item.amount ?? item.priceText);
  const stock = displayValue(item.inStock ?? item.available ?? item.availability ?? item.stock ?? item.isAvailable);
  const parts = [category ? `${name}（${category}）` : name];
  if (price) parts.push(`价格 ${price}`);
  if (stock) parts.push(`库存/可售 ${stock}`);
  return parts.join(' · ').replace(/\s+/g, ' ');
}

function productRef(category, name) {
  const key = encodeURIComponent(JSON.stringify([category, name]));
  return `${ADAPTER}@product=${key}`;
}

function parseProductAddress(address) {
  const match = /^product=(.+)$/.exec(address);
  if (!match) throw fail('未知的 product 地址', 'OBJECT_INVALID_REF');
  let parsed;
  try {
    parsed = JSON.parse(decodeURIComponent(match[1]));
  } catch {
    throw fail('product 地址编码无效', 'OBJECT_INVALID_REF');
  }
  if (!Array.isArray(parsed) || parsed.length !== 2 || parsed.some((value) => typeof value !== 'string')) {
    throw fail('product 地址格式无效', 'OBJECT_INVALID_REF');
  }
  return { category: parsed[0], name: parsed[1] };
}

function findProduct(data, category, name) {
  const hit = collectProducts(data).find(
    (entry) => entry.category === category && itemName(entry.item) === name,
  );
  if (!hit) throw fail('菜单中找不到该商品', 'OBJECT_NOT_FOUND');
  return hit;
}

function screenKey(screen) {
  const key = screen?.id ?? screen?.screenId ?? screen?.name ?? screen?.title;
  return typeof key === 'string' || typeof key === 'number' ? String(key) : '';
}

function overviewScreens(data) {
  const screens = data?.screens;
  return Array.isArray(screens) ? screens.filter((screen) => screen && typeof screen === 'object') : [];
}

function parseScreenAddress(address) {
  const match = /^screen=(.+)$/.exec(address);
  if (!match) throw fail('未知的 screen 地址', 'OBJECT_INVALID_REF');
  let key;
  try {
    key = decodeURIComponent(match[1]);
  } catch {
    throw fail('screen 地址编码无效', 'OBJECT_INVALID_REF');
  }
  if (!key) throw fail('screen 地址为空', 'OBJECT_INVALID_REF');
  return key;
}

async function resolveOverview(ctx) {
  const data = requireObject(await callTool(ctx, TOOL_OVERVIEW), '概览');
  return {
    type: 'overview',
    data,
    links: { menu: { ref: MENU_REF, text: '完整菜单' } },
  };
}

function menuItemRecords(data) {
  return collectProducts(data)
    .map(({ category, item }) => {
      const name = itemName(item);
      if (!name) return null;
      return { ref: productRef(category, name), text: formatItem(item, category) };
    })
    .filter(Boolean);
}

async function resolveMenu(ctx) {
  const data = await callTool(ctx, TOOL_MENU);
  return {
    type: 'collection',
    data: { items: menuItemRecords(data) },
    links: { overview: { ref: OVERVIEW_REF, text: '门店概览' } },
  };
}

async function resolveProduct(address, ctx) {
  const { category, name } = parseProductAddress(address);
  const data = await callTool(ctx, TOOL_MENU);
  const { item } = findProduct(data, category, name);
  return {
    type: 'product',
    data: { ...item, category },
    links: { overview: { ref: OVERVIEW_REF, text: '门店概览' } },
  };
}

async function resolveScreen(address, ctx) {
  const key = parseScreenAddress(address);
  const data = requireObject(await callTool(ctx, TOOL_OVERVIEW), '概览');
  const screen = overviewScreens(data).find((entry) => screenKey(entry) === key);
  if (!screen) throw fail('找不到该屏幕', 'OBJECT_NOT_FOUND');
  return {
    type: 'screen',
    data: screen,
    links: { overview: { ref: OVERVIEW_REF, text: '门店概览' } },
  };
}

export async function resolve(address, _options, ctx) {
  if (address === 'overview=current') return resolveOverview(ctx);
  if (address === 'menu=all') return resolveMenu(ctx);
  if (address.startsWith('product=')) return resolveProduct(address, ctx);
  if (address.startsWith('screen=')) return resolveScreen(address, ctx);
  throw fail(`未知地址：${address}`, 'OBJECT_INVALID_REF');
}

function searchHaystack({ category, item }) {
  const tags = Array.isArray(item?.tags) ? item.tags : [];
  const badges = Array.isArray(item?.badges) ? item.badges : [];
  const fields = [itemName(item), category, item?.description, item?.desc, ...tags, ...badges];
  return fields.filter((value) => typeof value === 'string').join(' ').toLowerCase();
}

export const engine = {
  id: 'gateway.search:screenfire-626df305',
  group: 'gateway.search',
  name: 'screenfire-626df305',
  displayName: 'ScreenFire 菜单搜索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['Latte', 'gluten free dessert', 'out of stock'],
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const keyword = String(query ?? '').trim().toLowerCase();
        const limit = Math.max(1, Math.min(Number(options?.recallLimit) || 10, 50));
        const data = await callTool(ctx, TOOL_MENU);
        const results = collectProducts(data)
          .filter((entry) => itemName(entry.item) && keyword && searchHaystack(entry).includes(keyword))
          .slice(0, limit)
          .map(({ category, item }) => ({
            ref: productRef(category, itemName(item)),
            text: formatItem(item, category),
          }));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || 'ScreenFire 菜单搜索失败' },
        };
      }
    },
  },
};
