const ADAPTER_ID = 'gold-standard-analytics-f214274e';
const CATALOG_INCLUDE = ['categories', 'compounds', 'tests', 'bundles', 'sample_requirements'];
const CATALOG_KEYS = ['tests', 'bundles', 'packages', 'items', 'results', 'entries', 'compounds', 'categories'];
const ORDER_KEYS = ['orders', 'items', 'results', 'entries', 'records'];

function makeError(message, code) {
  return Object.assign(new Error(message), { code });
}

function contentText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content.map((part) => (part && typeof part.text === 'string' ? part.text : '')).join('\n').trim();
}

function authLike(message) {
  return /unauth|401|403|forbidden|oauth|token|scope|permission|auth/i.test(String(message || ''));
}

function parsePayload(result) {
  if (result && result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = contentText(result);
  if (!text) throw makeError('上游未返回可解析内容', 'OBJECT_UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    throw makeError('上游返回内容不是 JSON', 'OBJECT_UPSTREAM_ERROR');
  }
}

async function readTool(ctx, tool, args, fallbackCode = 'OBJECT_UPSTREAM_ERROR') {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    throw makeError(`上游调用失败: ${error.message}`, fallbackCode);
  }
  if (!result || result.isError) {
    const message = contentText(result) || '上游工具返回错误';
    throw makeError(message, authLike(message) ? 'OBJECT_AUTH_REQUIRED' : fallbackCode);
  }
  return parsePayload(result);
}

function parseAddress(address, prefix) {
  const head = `${prefix}=`;
  if (typeof address !== 'string' || !address.startsWith(head)) {
    throw makeError(`未知地址，期望 ${prefix}=...`, 'OBJECT_INVALID_REF');
  }
  const raw = address.slice(head.length);
  if (!raw) throw makeError('地址缺少参数', 'OBJECT_INVALID_REF');
  return new URLSearchParams(raw);
}

function catalogHasEntries(data) {
  const buckets = [data, data && data.data].filter((v) => v && typeof v === 'object' && !Array.isArray(v));
  let sawBucket = false;
  for (const bucket of buckets) {
    for (const key of CATALOG_KEYS) {
      if (!Array.isArray(bucket[key])) continue;
      sawBucket = true;
      if (bucket[key].length > 0) return true;
    }
  }
  return sawBucket ? false : null;
}

async function resolvePrice(address, ctx) {
  const params = parseAddress(address, 'price');
  const category = String(params.get('category') || '').trim();
  const query = String(params.get('query') || '').trim();
  if (!category && !query) throw makeError('price 地址至少需要 category 或 query', 'OBJECT_INVALID_REF');
  const args = { include: CATALOG_INCLUDE };
  if (category) args.category = category;
  if (query) args.query = query;
  const data = await readTool(ctx, 'gsa.catalog.list', args, 'OBJECT_UPSTREAM_ERROR');
  if (catalogHasEntries(data) === false) throw makeError('未找到匹配的检测项目或价格', 'OBJECT_NOT_FOUND');
  return { type: 'price', data };
}

async function resolveOrder(address, ctx) {
  const params = parseAddress(address, 'order');
  const reference = String(params.get('reference') || '').trim();
  if (!reference) throw makeError('order 地址缺少 reference', 'OBJECT_INVALID_REF');
  const data = await readTool(ctx, 'gsa.order.get', { reference }, 'OBJECT_UPSTREAM_ERROR');
  if (!data || typeof data !== 'object') throw makeError('订单响应为空', 'OBJECT_NOT_FOUND');
  if (data.found === false) throw makeError('未找到该订单', 'OBJECT_NOT_FOUND');
  return { type: 'order', data };
}

function findOrderArray(value, depth = 0) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object' || depth > 2) return null;
  for (const key of ORDER_KEYS) {
    if (Array.isArray(value[key])) return value[key];
  }
  for (const key of ['data', 'result', 'page']) {
    const found = findOrderArray(value[key], depth + 1);
    if (found) return found;
  }
  return null;
}

function orderReference(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const value = entry.reference ?? entry.orderNumber ?? entry.number ?? entry.id;
  return value === undefined || value === null || value === '' ? null : String(value);
}

function orderSummary(entry, reference) {
  const status = entry.status ?? entry.stage ?? entry.state;
  const created = entry.createdAt ?? entry.created_at ?? entry.placedAt;
  return [reference, status, created].filter(Boolean).join(' · ').replace(/\s+/g, ' ').trim();
}

async function resolveOrders(address, ctx) {
  const params = parseAddress(address, 'orders');
  const scope = String(params.get('scope') || 'recent').trim();
  if (scope !== 'recent') throw makeError('仅支持 scope=recent', 'OBJECT_INVALID_REF');
  const data = await readTool(ctx, 'gsa.order.list', {}, 'OBJECT_UPSTREAM_ERROR');
  const rows = findOrderArray(data);
  if (!rows) throw makeError('上游订单列表缺少订单数组', 'OBJECT_UPSTREAM_ERROR');
  const items = [];
  for (const row of rows) {
    const reference = orderReference(row);
    if (!reference) continue;
    items.push({
      ref: `${ADAPTER_ID}@order=reference=${encodeURIComponent(reference)}`,
      text: orderSummary(row, reference) || `订单 ${reference}`
    });
  }
  if (rows.length > 0 && items.length === 0) throw makeError('订单列表条目缺少可定位引用', 'OBJECT_UPSTREAM_ERROR');
  return { type: 'collection', data: { items } };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw makeError('地址必须是字符串', 'OBJECT_INVALID_REF');
  if (address.startsWith('price=')) return resolvePrice(address, ctx);
  if (address.startsWith('order=')) return resolveOrder(address, ctx);
  if (address.startsWith('orders=')) return resolveOrders(address, ctx);
  throw makeError('未知地址类型', 'OBJECT_INVALID_REF');
}

function entryLabel(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return '';
  const keys = ['name', 'title', 'testName', 'bundleName', 'packageName', 'compoundName', 'label'];
  for (const key of keys) {
    if (typeof entry[key] === 'string' && entry[key].trim()) return entry[key].trim();
  }
  return '';
}

function entryCategory(entry) {
  if (!entry || typeof entry !== 'object') return '';
  if (typeof entry.categoryName === 'string') return entry.categoryName;
  if (typeof entry.category === 'string') return entry.category;
  if (entry.category && typeof entry.category.name === 'string') return entry.category.name;
  if (typeof entry.categoryId === 'string') return entry.categoryId;
  return '';
}

function entryPrice(entry) {
  const keys = ['listPriceCents', 'priceCents', 'fromPriceCents', 'listPrice', 'price'];
  for (const key of keys) {
    const value = entry[key];
    if (typeof value !== 'number') continue;
    return key.endsWith('Cents') ? `$${(value / 100).toFixed(2)}` : String(value);
  }
  return '';
}

function collectNamed(value, out, depth, inheritedCategory) {
  if (out.length >= 40 || depth > 4 || value === null || value === undefined) return;
  if (Array.isArray(value)) {
    for (const item of value) {
      if (item && typeof item === 'object' && !Array.isArray(item) && entryLabel(item)) {
        out.push({ entry: item, category: entryCategory(item) || inheritedCategory });
      } else {
        collectNamed(item, out, depth + 1, inheritedCategory);
      }
    }
    return;
  }
  if (typeof value !== 'object') return;
  const category = entryCategory(value) || inheritedCategory;
  for (const child of Object.values(value)) {
    if (child && typeof child === 'object') collectNamed(child, out, depth + 1, category);
  }
}

function cleanLine(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function candidateFromNamed(named, seen) {
  const label = entryLabel(named.entry);
  if (!label) return null;
  const category = cleanLine(named.category || entryCategory(named.entry));
  const key = `${category}\u0000${label}`;
  if (seen.has(key)) return null;
  seen.add(key);
  const price = entryPrice(named.entry);
  const text = cleanLine([label, price, category ? `[${category}]` : ''].filter(Boolean).join(' · '));
  const ref = category
    ? `${ADAPTER_ID}@price=category=${encodeURIComponent(category)}&query=${encodeURIComponent(label)}`
    : `${ADAPTER_ID}@price=query=${encodeURIComponent(label)}`;
  return { ref, text: text || label };
}

function buildCandidates(data, query, limit) {
  const named = [];
  collectNamed(data, named, 0, '');
  const seen = new Set();
  const results = [];
  for (const item of named) {
    const candidate = candidateFromNamed(item, seen);
    if (candidate) results.push(candidate);
    if (results.length >= limit) break;
  }
  if (results.length === 0) {
    results.push({
      ref: `${ADAPTER_ID}@price=query=${encodeURIComponent(query)}`,
      text: cleanLine(`检测项目与价格目录：${query}`)
    });
  }
  return results;
}

export const engine = {
  id: 'gateway.search:gold-standard-analytics-f214274e',
  group: 'gateway.search',
  name: 'gold-standard-analytics-f214274e',
  displayName: 'Gold Standard Analytics 检测项目与价格',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['purity testing supplements', 'heavy metals testing']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = cleanLine(query);
        if (!q) throw makeError('搜索词不能为空', 'SEARCH_INVALID_QUERY');
        const data = await readTool(ctx, 'gsa.catalog.list', { query: q, include: CATALOG_INCLUDE });
        const requested = Number(options && options.recallLimit);
        const limit = Math.min(Math.max(Number.isFinite(requested) && requested > 0 ? requested : 10, 1), 20);
        return { ok: true, latencyMs: Date.now() - started, results: buildCandidates(data, q, limit) };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error.message || '搜索失败' }
        };
      }
    }
  }
};
