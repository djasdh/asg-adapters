const ADAPTER = 'foodcalorie-china-bd9ff859';
const SEARCH_SOURCE = 'foodcalorie_search_food_by_name';

const NAME_KEYS = ['name', 'food_name', 'item_name', 'food'];
const BRAND_KEYS = ['brand', 'brand_name', 'chain', 'restaurant'];
const CALORIE_KEYS = ['calories', 'calories_kcal', 'kcal', 'energy_kcal'];

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function pick(object, keys) {
  if (!isObject(object)) return '';
  for (const key of keys) {
    const value = object[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return '';
}

function nameOf(item) {
  return pick(item, NAME_KEYS);
}

function brandOf(item) {
  return pick(item, BRAND_KEYS);
}

function calorieOf(item) {
  return pick(item, CALORIE_KEYS);
}

function isFood(value) {
  return isObject(value) && Boolean(nameOf(value));
}

function findFoods(payload) {
  if (Array.isArray(payload)) return payload.filter(isFood);
  if (!isObject(payload)) return [];
  for (const value of Object.values(payload)) {
    const found = Array.isArray(value) ? value.filter(isFood) : findFoods(value);
    if (found.length) return found;
  }
  return [];
}

function textContent(response) {
  const content = Array.isArray(response.content) ? response.content : [];
  const part = content.find((entry) => entry && entry.type === 'text' && typeof entry.text === 'string');
  return part ? part.text : '';
}

function parsePayload(response) {
  if (!isObject(response)) throw new Error('上游响应为空');
  if (response.structuredContent != null) return response.structuredContent;
  const text = textContent(response);
  if (!text) throw new Error('上游未返回文本数据');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游返回内容不是 JSON');
  }
}

function errorText(response) {
  return textContent(response).trim() || '上游工具返回错误';
}

async function callJson(ctx, source, args, signal) {
  const response = await ctx.mcp.call(source, args, { signal });
  if (response && response.isError) throw new Error(errorText(response));
  return parsePayload(response);
}

function foodRef(item) {
  const name = nameOf(item);
  if (!name) return '';
  const brand = brandOf(item);
  const base = `${ADAPTER}@food=${encodeURIComponent(name)}`;
  return brand ? `${base}&brand=${encodeURIComponent(brand)}` : base;
}

function summary(item) {
  const parts = [nameOf(item)];
  const brand = brandOf(item);
  const calories = calorieOf(item);
  if (brand) parts.push(`品牌:${brand}`);
  if (calories) parts.push(`热量:${calories}千卡`);
  return parts.join(' | ').replace(/\s+/g, ' ').trim();
}

function toResults(foods, limit) {
  const results = [];
  for (const item of foods) {
    if (results.length >= limit) break;
    results.push({ ref: foodRef(item), text: summary(item) });
  }
  return results;
}

function parseFoodAddress(address) {
  if (typeof address !== 'string' || !address.startsWith('food=')) {
    throw Object.assign(new Error('未知的食品地址'), { code: 'OBJECT_INVALID_REF' });
  }
  const params = new URLSearchParams(address);
  const name = (params.get('food') || '').trim();
  const brand = (params.get('brand') || '').trim();
  if (!name) throw Object.assign(new Error('缺少食品名称'), { code: 'OBJECT_INVALID_REF' });
  return { name, brand };
}

function sameText(left, right) {
  return left.normalize('NFKC').trim().toLowerCase() === right.normalize('NFKC').trim().toLowerCase();
}

export async function resolve(address, { signal }, ctx) {
  const { name, brand } = parseFoodAddress(address);
  const payload = await callJson(ctx, SEARCH_SOURCE, { query: name }, signal);
  const byName = findFoods(payload).filter((item) => sameText(nameOf(item), name));
  const matched = brand ? byName.filter((item) => sameText(brandOf(item), brand)) : byName;
  if (!matched.length) {
    throw Object.assign(new Error('未找到该食品'), { code: 'OBJECT_NOT_FOUND' });
  }
  if (!brand && matched.length > 1) {
    throw Object.assign(new Error('存在多个同名食品，请指定品牌'), { code: 'OBJECT_INVALID_REF' });
  }
  return { type: 'food', data: matched[0] };
}

function limitOf(options) {
  const value = Number(options && options.recallLimit);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 10;
}

export const engine = {
  id: `gateway.search:${ADAPTER}`,
  group: 'gateway.search',
  name: 'foodcalorie-china',
  displayName: 'FoodCalorie China 食品营养',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['苹果', '鸡胸肉', '瑞幸 生椰拿铁']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const keyword = String(query == null ? '' : query).trim();
      if (!keyword) {
        return { ok: false, latencyMs: 0, error: { kind: 'api', message: '查询不能为空' } };
      }
      try {
        const payload = await callJson(ctx, SEARCH_SOURCE, { query: keyword }, options && options.signal);
        const results = toResults(findFoods(payload), limitOf(options));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: (error && error.message) || '上游查询失败' }
        };
      }
    }
  }
};
