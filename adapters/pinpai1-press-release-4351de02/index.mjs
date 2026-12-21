const ADAPTER = 'pinpai1-press-release-4351de02';
const SEARCH_ENGINE_ID = `gateway.search:${ADAPTER}`;
const SECRET_KEYS = new Set([
  'media_key',
  'mediaKey',
  'access_token',
  'refresh_token',
  'id_token',
]);
const LIST_KEYS = ['items', 'list', 'media', 'results', 'records', 'orders'];
const ORDER_PARAMS = new Set(['page', 'page_size', 'status']);
const AUTH_RE = /unauthori[sz]ed|authentication|authorization|oauth|bearer|access[_\s-]?token|登录|授权|认证/i;
const NOT_FOUND_RE = /not[\s_-]*found|不存在|找不到|no such/i;

function codedError(message, code) {
  return Object.assign(new Error(message), { code });
}

function fail(message, code) {
  throw codedError(message, code);
}

function isObject(value) {
  return value !== null && typeof value === 'object';
}

function sanitize(value) {
  if (Array.isArray(value)) return value.map(sanitize);
  if (!isObject(value)) return value;
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (!SECRET_KEYS.has(key)) out[key] = sanitize(item);
  }
  return out;
}

function oneLine(value, max = 600) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function describe(value, max = 600) {
  const clean = sanitize(value);
  if (typeof clean === 'string') return oneLine(clean, max);
  if (isObject(clean) && !Array.isArray(clean) && typeof clean.name === 'string') {
    const { name, ...rest } = clean;
    return oneLine(`${name} ${JSON.stringify(rest)}`, max);
  }
  return oneLine(JSON.stringify(clean), max);
}

function positiveId(value) {
  const digits = typeof value === 'number' ? String(value) : value;
  if (typeof digits !== 'string' || !/^[1-9]\d*$/.test(digits)) return null;
  const number = Number(digits);
  return Number.isSafeInteger(number) ? number : null;
}

function mediaIdOf(row) {
  return isObject(row) ? positiveId(row.media_id) : null;
}

function orderIdOf(row) {
  return isObject(row) ? positiveId(row.rwid) : null;
}

function mediaRef(id) {
  return `${ADAPTER}@media=${id}`;
}

function firstText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  for (const part of result.content) {
    if (part && typeof part.text === 'string' && part.text.trim()) return part.text;
  }
  return '';
}

function unwrapResult(result) {
  if (result.structuredContent != null) return result.structuredContent;
  const text = firstText(result);
  if (!text) fail('上游返回为空', 'OBJECT_INVALID_RESPONSE');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function toolFailure(result) {
  const text = firstText(result);
  if (AUTH_RE.test(text)) return codedError('需要品牌一号账号授权', 'OBJECT_AUTH_REQUIRED');
  if (NOT_FOUND_RE.test(text)) return codedError('对象不存在或无权访问', 'OBJECT_NOT_FOUND');
  return codedError('上游工具调用失败', 'OBJECT_INVALID_RESPONSE');
}

async function callTool(ctx, name, args) {
  const result = await ctx.mcp.call(name, args);
  if (!result || result.isError) throw toolFailure(result);
  return unwrapResult(result);
}

function extractList(payload, depth = 0) {
  if (Array.isArray(payload)) return payload;
  if (!isObject(payload)) return null;
  if (depth > 2) return null;
  for (const key of LIST_KEYS) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  return extractList(payload.data, depth + 1);
}

function objectData(payload, label) {
  if (!isObject(payload) || Array.isArray(payload)) {
    fail(`上游${label}格式无法识别`, 'OBJECT_INVALID_RESPONSE');
  }
  return sanitize(payload);
}

function elapsed(start) {
  return Math.max(0, Date.now() - start);
}

function errorMessage(error) {
  if (error && typeof error.message === 'string') return error.message;
  return String(error);
}

function searchLimit(options) {
  const value = Number(options?.recallLimit ?? 10);
  if (!Number.isFinite(value)) return 10;
  return Math.min(50, Math.max(1, Math.trunc(value)));
}

function buildSearchArgs(query, options) {
  const text = typeof query === 'string' ? query.trim() : '';
  if (!text) fail('搜索词不能为空', 'OBJECT_INVALID_REF');
  return { query: text, limit: searchLimit(options) };
}

function collectSearchResults(rows, limit) {
  const results = [];
  for (const row of rows) {
    const id = mediaIdOf(row);
    if (id != null) results.push({ ref: mediaRef(id), text: describe(row) });
    if (results.length >= limit) break;
  }
  return results;
}

function toSearchResults(payload, options) {
  const rows = extractList(payload);
  if (!rows) fail('上游返回格式无法识别', 'OBJECT_INVALID_RESPONSE');
  const results = collectSearchResults(rows, searchLimit(options));
  if (rows.length > 0 && results.length === 0) {
    fail('上游媒体记录缺少 media_id', 'OBJECT_INVALID_RESPONSE');
  }
  return results;
}

function intParam(raw, fallback, min, max) {
  if (raw == null) return fallback;
  if (!/^-?\d+$/.test(raw)) fail('参数格式无效', 'OBJECT_INVALID_REF');
  const number = Number(raw);
  if (!Number.isSafeInteger(number) || number < min || number > max) {
    fail('参数超出范围', 'OBJECT_INVALID_REF');
  }
  return number;
}

function parseOrdersQuery(query) {
  const params = new URLSearchParams(query);
  for (const key of params.keys()) {
    if (!ORDER_PARAMS.has(key)) fail(`不支持的订单参数：${key}`, 'OBJECT_INVALID_REF');
  }
  const page = intParam(params.get('page'), 1, 1, 1000000);
  const pageSize = intParam(params.get('page_size'), 20, 1, 50);
  const rawStatus = params.get('status');
  if (rawStatus == null) return { page, page_size: pageSize };
  return { page, page_size: pageSize, status: intParam(rawStatus, 0, 0, 3) };
}

function ordersAddress(page, pageSize, status) {
  const params = new URLSearchParams();
  if (page !== 1) params.set('page', String(page));
  if (pageSize !== 20) params.set('page_size', String(pageSize));
  if (status !== undefined) params.set('status', String(status));
  const query = params.toString();
  return query ? `orders?${query}` : 'orders';
}

function orderItems(rows) {
  const items = [];
  for (const row of rows) {
    const id = orderIdOf(row);
    if (id != null) items.push({ ref: `${ADAPTER}@order=${id}`, text: describe(row, 300) });
  }
  return items;
}

function orderPage(args, items) {
  const data = { items, page: args.page, page_size: args.page_size };
  if (args.status !== undefined) data.status = args.status;
  return data;
}

function orderLinks(args, count) {
  const links = {};
  if (args.page > 1) {
    const address = ordersAddress(args.page - 1, args.page_size, args.status);
    links.prev = { ref: `${ADAPTER}@${address}`, text: '上一页' };
  }
  if (count >= args.page_size) {
    const address = ordersAddress(args.page + 1, args.page_size, args.status);
    links.next = { ref: `${ADAPTER}@${address}`, text: '下一页' };
  }
  return links;
}

function attachLinks(result, links) {
  if (Object.keys(links).length === 0) return result;
  return { ...result, links };
}

async function resolveMedia(rawId, ctx) {
  const id = positiveId(rawId);
  if (id == null) fail('媒体编号无效', 'OBJECT_INVALID_REF');
  const payload = await callTool(ctx, 'pinpai1_release_get_media_detail', { media_id: id });
  return { type: 'media', data: objectData(payload, '媒体详情') };
}

async function resolveOrder(rawId, ctx) {
  const id = positiveId(rawId);
  if (id == null) fail('订单编号无效', 'OBJECT_INVALID_REF');
  const payload = await callTool(ctx, 'pinpai1_release_get_order_detail', { rwid: id });
  return { type: 'order', data: objectData(payload, '订单详情') };
}

async function resolveAccount(ctx) {
  const payload = await callTool(ctx, 'pinpai1_release_get_my_account', {});
  return { type: 'account', data: objectData(payload, '账户信息') };
}

async function resolveOrders(address, ctx) {
  const cut = address.indexOf('?');
  const query = cut === -1 ? '' : address.slice(cut + 1);
  const args = parseOrdersQuery(query);
  const payload = await callTool(ctx, 'pinpai1_release_list_my_orders', args);
  const rows = extractList(payload);
  if (!rows) fail('上游订单列表格式无法识别', 'OBJECT_INVALID_RESPONSE');
  const items = orderItems(rows);
  if (rows.length > 0 && items.length === 0) {
    fail('上游订单记录缺少 rwid', 'OBJECT_INVALID_RESPONSE');
  }
  return attachLinks(
    { type: 'collection', data: orderPage(args, items) },
    orderLinks(args, rows.length),
  );
}

export async function resolve(address, _meta, ctx) {
  const ref = String(address ?? '');
  let match = /^media=([1-9]\d*)$/.exec(ref);
  if (match) return resolveMedia(match[1], ctx);
  match = /^order=([1-9]\d*)$/.exec(ref);
  if (match) return resolveOrder(match[1], ctx);
  if (/^orders(?:\?.*)?$/.test(ref)) return resolveOrders(ref, ctx);
  if (ref === 'account=me') return resolveAccount(ctx);
  fail('未知地址', 'OBJECT_INVALID_REF');
}

export const engine = {
  id: SEARCH_ENGINE_ID,
  group: 'gateway.search',
  name: 'pinpai1_press_release',
  displayName: '品牌一号媒体搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['教育 门户 高权重', '财经 媒体 发稿'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const args = buildSearchArgs(query, options);
        const payload = await callTool(ctx, 'pinpai1_release_search_media', args);
        return {
          ok: true,
          latencyMs: elapsed(started),
          results: toSearchResults(payload, options),
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: elapsed(started),
          error: { kind: 'api', message: errorMessage(error) },
        };
      }
    },
  },
};
