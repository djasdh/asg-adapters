const ADAPTER = 'resell-pro-c644c85a';
const WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const FILTER_KEYS = [
  'keywords',
  'brand',
  'category',
  'condition',
  'size',
  'color',
  'material',
  'video_game_platform',
  'pattern',
];
const ROW_KEYS = ['items', 'results', 'listings', 'sales', 'rows'];

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string' || !address) throw invalidRef('对象地址为空');
  if (address.startsWith('listing=')) return readListing(address.slice(8), ctx);
  if (address.startsWith('product?')) return readProduct(address.slice(8), ctx);
  if (address.startsWith('price?')) return readPrice(address.slice(6), ctx);
  throw invalidRef('未知对象地址');
}

export const engine = {
  id: 'gateway.search:resell-pro-c644c85a',
  group: 'gateway.search',
  name: 'resell-pro-c644c85a',
  displayName: 'Resell Pro 成交搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Nike hoodie', 'Carhartt jacket'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = normalizeQuery(query);
        if (options?.signal?.aborted) throw new Error('搜索已取消');
        const to = new Date();
        const from = new Date(to.getTime() - WINDOW_MS);
        const limit = searchLimit(options?.recallLimit);
        const data = await callTool(ctx, 'search_sold_items', {
          keywords: q,
          sold_observed_from: from.toISOString(),
          sold_observed_to: to.toISOString(),
          sort: 'sold_observed_desc',
          limit,
        });
        if (data?.available === false) {
          throw new Error(oneLine(data.message ?? data.reason) || '成交搜索暂不可用');
        }
        const results = collectResults(findRows(data), limit, samplePrefix(data));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: 'api',
            message: oneLine(messageOf(error)).slice(0, 500) || '成交搜索失败',
          },
        };
      }
    },
  },
};

async function readListing(rawId, ctx) {
  const id = cleanId(rawId);
  if (!id) throw invalidRef('listing 地址应包含正整数的数字 item_id');
  const data = await callTool(ctx, 'get_item_details', { item_id: Number(id) });
  const item = extractItem(data);
  if (!item) {
    throw Object.assign(new Error(`未找到 Vinted 商品 ${id}`), { code: 'OBJECT_NOT_FOUND' });
  }
  const links = listingLinks(item);
  return links ? { type: 'listing', data: item, links } : { type: 'listing', data: item };
}

async function readProduct(query, ctx) {
  const params = new URLSearchParams(query);
  const args = segmentArgs(params);
  const data = await callTool(ctx, 'analyze_market_segment', args);
  return { type: 'product', data };
}

async function readPrice(query, ctx) {
  const params = new URLSearchParams(query);
  const args = brandPriceArgs(params);
  const data = await callTool(ctx, 'get_brand_breakdown', args);
  return { type: 'price', data };
}

function segmentArgs(params) {
  const args = {};
  copyStrings(params, FILTER_KEYS, args);
  copyNumbers(params, ['min_price', 'max_price'], args);
  const country = parseCountry(params.get('country'));
  if (country) args.country = country;
  args.period_days = parseEnumPeriod(params.get('period_days'), [7, 14, 30, 90], 30);
  if (!FILTER_KEYS.some(key => Boolean(args[key]))) {
    throw invalidRef('product 至少需要一个商品筛选条件');
  }
  return args;
}

function brandPriceArgs(params) {
  const args = {};
  const brand = clean(params.get('brand'));
  const brandId = clean(params.get('brand_id'));
  if (brandId) {
    if (brand) throw invalidRef('brand 与 brand_id 只能提供其一');
    if (!/^\d+$/.test(brandId)) throw invalidRef('brand_id 必须为正整数');
    args.brand_id = Number(brandId);
  } else if (brand) {
    args.brand = brand;
  } else {
    throw invalidRef('price 需要 brand 或 brand_id');
  }
  const country = parseCountry(params.get('country'));
  if (country) args.country = country;
  const period = parseRangePeriod(params.get('period_days'), 7, 90);
  if (period) args.period_days = period;
  return args;
}

function copyStrings(params, keys, target) {
  for (const key of keys) {
    const value = clean(params.get(key));
    if (value) target[key] = value;
  }
}

function copyNumbers(params, keys, target) {
  for (const key of keys) {
    const raw = clean(params.get(key));
    if (!raw) continue;
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0) throw invalidRef(`${key} 需为非负数字`);
    target[key] = value;
  }
}

function parseCountry(raw) {
  const value = clean(raw).toLowerCase();
  if (!value) return '';
  if (!/^[a-z]{2}$/.test(value)) throw invalidRef('country 需为两位字母国家代码');
  return value;
}

function parseEnumPeriod(raw, allowed, fallback) {
  const value = clean(raw);
  if (!value) return fallback;
  const number = Number(value);
  if (!allowed.includes(number)) throw invalidRef('period_days 取值无效');
  return number;
}

function parseRangePeriod(raw, min, max) {
  const value = clean(raw);
  if (!value) return null;
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw invalidRef(`period_days 需为 ${min}–${max} 的整数`);
  }
  return number;
}

function listingLinks(item) {
  const brand = labelOf(item.brand);
  if (brand.length < 2) return undefined;
  const params = new URLSearchParams({ brand, period_days: '30' });
  const country = clean(item.country ?? item.market ?? item.country_code).toLowerCase();
  if (/^[a-z]{2}$/.test(country)) params.set('country', country);
  return {
    price: {
      ref: `${ADAPTER}@price?${params.toString()}`,
      text: `${brand} 品牌成交价格分布`,
    },
  };
}

function extractItem(data) {
  if (!isObject(data) || data.available === false) return null;
  const item = pickItem(data);
  if (!isObject(item) || item.available === false) return null;
  if (item.id == null && item.item_id == null) return null;
  return item;
}

function pickItem(data) {
  if (isObject(data.item)) return data.item;
  if (isObject(data.data)) return pickItem(data.data);
  if (Array.isArray(data.items) && data.items.length === 1 && isObject(data.items[0])) {
    return data.items[0];
  }
  return data;
}

function findRows(data) {
  if (Array.isArray(data)) return data;
  if (!isObject(data)) return [];
  const direct = ROW_KEYS.map(key => data[key]).find(Array.isArray);
  if (direct) return direct;
  const nested = data.data ?? data.result;
  if (Array.isArray(nested)) return nested;
  return [];
}

function collectResults(rows, limit, prefix) {
  const results = [];
  const seen = new Set();
  for (const row of rows) {
    const candidate = toCandidate(row, prefix);
    if (!candidate) continue;
    if (seen.has(candidate.ref)) continue;
    seen.add(candidate.ref);
    results.push(candidate);
    if (results.length >= limit) break;
  }
  return results;
}

function toCandidate(row, prefix) {
  if (!isObject(row)) return null;
  const id = cleanId(row.item_id ?? row.id ?? row.vinted_item_id ?? row.listing_id);
  if (!id) return null;
  const title = oneLine(row.title ?? row.name ?? row.item_title) || 'Vinted 商品';
  const parts = [title, formatPrice(row), formatMeta(row), `item_id=${id}`].filter(Boolean);
  return { ref: `${ADAPTER}@listing=${id}`, text: prefix + parts.join(' | ') };
}

function cleanId(value) {
  const text = String(value ?? '').trim();
  if (!/^\d+$/.test(text)) return '';
  const number = Number(text);
  if (!Number.isSafeInteger(number) || number <= 0) return '';
  return String(number);
}

function formatPrice(row) {
  const raw = row.price ?? row.sold_price ?? row.price_amount;
  if (raw == null) return '';
  const amount = isObject(raw) ? (raw.amount ?? raw.value ?? '') : raw;
  const currency = row.currency ?? (isObject(raw) ? raw.currency : '') ?? '';
  if (amount === '') return '';
  return oneLine(`成交观察价 ${amount}${currency ? ` ${currency}` : ''}`);
}

function formatMeta(row) {
  return [row.brand, row.size, row.condition]
    .map(labelOf)
    .filter(Boolean)
    .join(' / ');
}

function labelOf(value) {
  if (typeof value === 'string' || typeof value === 'number') return oneLine(value);
  if (isObject(value)) return labelOf(value.name ?? value.title ?? value.label);
  return '';
}

function samplePrefix(data) {
  if (!isObject(data)) return '';
  if (data.sample_data === true) return '[样例数据] ';
  if (isObject(data.demo) && data.demo.sample_data === true) return '[样例数据] ';
  return '';
}

function normalizeQuery(query) {
  const value = typeof query === 'string' ? query.trim() : '';
  if (value.length < 2 || value.length > 64) {
    throw new Error('查询词长度需为 2–64 个字符');
  }
  return value;
}

function searchLimit(value) {
  const number = Math.floor(Number(value));
  if (!Number.isFinite(number) || number < 1) return 10;
  return Math.min(50, number);
}

async function callTool(ctx, tool, args) {
  try {
    const result = await ctx.mcp.call(tool, args);
    return unwrap(result, tool);
  } catch (error) {
    if (error && typeof error.code === 'string' && error.code.startsWith('OBJECT_')) throw error;
    throw classify(messageOf(error), tool);
  }
}

function unwrap(result, tool) {
  if (!result) throw classify('', tool);
  if (result.isError) throw classify(resultText(result), tool);
  if (result.structuredContent) return result.structuredContent;
  const text = resultText(result);
  if (!text.trim()) throw classify('', tool);
  try {
    return JSON.parse(text);
  } catch {
    throw classify('上游返回无法解析为 JSON', tool);
  }
}

function resultText(result) {
  if (!result) return '';
  if (!Array.isArray(result.content)) return '';
  return result.content
    .map(part => (part && typeof part.text === 'string' ? part.text : ''))
    .join('\n');
}

function classify(message, label) {
  const text = oneLine(message) || `${label} 调用失败`;
  const code = isAuthMessage(text)
    ? 'OBJECT_AUTH_REQUIRED'
    : isNotFoundMessage(text)
      ? 'OBJECT_NOT_FOUND'
      : 'UPSTREAM_ERROR';
  return Object.assign(new Error(text.slice(0, 500)), { code });
}

function isAuthMessage(text) {
  return /unauthor|oauth|authentication|forbidden|api[ -]?key|token|sign[ -]?in|log[ -]?in|\b401\b|\b403\b|credential/i.test(
    text,
  );
}

function isNotFoundMessage(text) {
  return /not found|no such|does not exist|unknown item|\b404\b/i.test(text);
}

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error ?? '');
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function clean(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
}
