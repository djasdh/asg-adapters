const ADAPTER_ID = 'upfront-b24ecb15';

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function firstDefined(object, keys) {
  if (!isRecord(object)) return null;
  for (const key of keys) {
    const value = object[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return null;
}

function textContent(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  const found = parts.find(part => part && part.type === 'text' && typeof part.text === 'string');
  return found ? found.text : '';
}

function isAuthMessage(message) {
  return /\b(401|403)\b|unauthori[sz]ed|authentication|api key/i.test(message);
}

function throwToolError(result, action) {
  const detail = textContent(result).trim();
  const message = detail || '上游返回错误';
  if (isAuthMessage(message)) {
    throw fail('OBJECT_AUTH_REQUIRED', `${action}需要有效的 UPFRONT API Key`);
  }
  throw new Error(`${action}失败：${message.slice(0, 300)}`);
}

function payloadOf(result, action) {
  if (!result) throw new Error(`${action}未返回结果`);
  if (result.isError) throwToolError(result, action);
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = textContent(result).trim();
  if (!text) throw new Error(`${action}返回空结果`);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${action}返回了无法解析的数据`);
  }
}

async function callTool(ctx, tool, args, action) {
  const result = await ctx.mcp.call(tool, args);
  return payloadOf(result, action);
}

function parseAddress(address) {
  const text = String(address ?? '');
  const index = text.indexOf('=');
  if (index <= 0 || index === text.length - 1) throw fail('OBJECT_INVALID_REF', '未知地址');
  const type = text.slice(0, index);
  if (type !== 'event' && type !== 'venue') throw fail('OBJECT_INVALID_REF', '未知地址');
  let value;
  try {
    value = decodeURIComponent(text.slice(index + 1));
  } catch {
    throw fail('OBJECT_INVALID_REF', '地址编码无效');
  }
  if (!value.trim()) throw fail('OBJECT_INVALID_REF', '地址为空');
  return { type, value: value.trim() };
}

function nameOf(value) {
  if (typeof value === 'string') return value.trim() || null;
  if (!isRecord(value)) return null;
  const name = firstDefined(value, ['name', 'title', 'label']);
  return typeof name === 'string' ? name.trim() || null : null;
}

function eventList(payload) {
  if (Array.isArray(payload)) return payload;
  if (!isRecord(payload)) return [];
  for (const key of ['events', 'results', 'items', 'data']) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  if (isRecord(payload.event)) return [payload.event];
  return [];
}

function eventTitle(event) {
  return nameOf(event.title) ?? nameOf(event.name) ?? nameOf(event.event) ??
    nameOf(event.event_title) ?? '未命名活动';
}

function eventKey(event) {
  const value = firstDefined(event, ['id', 'event_id', 'slug', 'key', 'url']);
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  return String(value).trim() || null;
}

function eventRecord(payload) {
  if (!isRecord(payload)) return null;
  if (isRecord(payload.event)) return payload.event;
  if (isRecord(payload.data)) return isRecord(payload.data.event) ? payload.data.event : payload.data;
  return payload;
}

function hasIdentity(record) {
  return Boolean(firstDefined(record, ['id', 'event_id', 'slug', 'title', 'name', 'event']));
}

function validEvent(record) {
  return isRecord(record) && hasIdentity(record);
}

function payloadPrices(payload) {
  const containers = [payload, isRecord(payload) ? payload.data : null];
  for (const container of containers) {
    const found = firstDefined(container, ['prices', 'listings']);
    if (Array.isArray(found)) return found;
  }
  return null;
}

function applyPrices(data, payload) {
  const prices = payloadPrices(payload);
  if (!prices) return data;
  if (Array.isArray(firstDefined(data, ['prices', 'listings']))) return data;
  data.prices = prices;
  return data;
}

function venueNameOf(record) {
  if (!isRecord(record)) return null;
  for (const field of ['venue', 'venue_name', 'venueName', 'arena']) {
    const name = nameOf(record[field]);
    if (name) return name;
  }
  return null;
}

function buildEvent(payload) {
  const record = eventRecord(payload);
  if (!validEvent(record)) throw new Error('上游事件数据不完整');
  const data = applyPrices({ ...record }, payload);
  const venue = venueNameOf(record) ?? venueNameOf(payload);
  if (!venue) return { type: 'event', data };
  return {
    type: 'event',
    data,
    links: {
      venue: {
        ref: `${ADAPTER_ID}@venue=${encodeURIComponent(venue)}`,
        text: venue
      }
    }
  };
}

async function findBySearch(ctx, query) {
  const payload = await callTool(ctx, 'find_events', { query, limit: 5 }, '搜索活动');
  const usable = eventList(payload).filter(isRecord).filter(event => eventKey(event) !== null);
  if (usable.length === 0) throw fail('OBJECT_NOT_FOUND', '未找到带可用标识的匹配活动');
  const wanted = query.trim().toLowerCase();
  const exact = usable.find(event => eventTitle(event).toLowerCase() === wanted);
  return exact ?? usable[0];
}

async function fetchEventBySearch(ctx, key) {
  const found = await findBySearch(ctx, key);
  const id = eventKey(found);
  const payload = await callTool(ctx, 'compare_prices', { event_id: id }, '读取活动报价');
  return buildEvent(payload);
}

async function resolveEvent(ctx, key) {
  try {
    const payload = await callTool(ctx, 'compare_prices', { event_id: key }, '读取活动报价');
    return buildEvent(payload);
  } catch (error) {
    if (error?.code === 'OBJECT_AUTH_REQUIRED') throw error;
    return fetchEventBySearch(ctx, key);
  }
}

function venueRecord(payload) {
  if (!isRecord(payload)) return null;
  return isRecord(payload.data) ? payload.data : payload;
}

async function resolveVenue(ctx, key) {
  const guidePromise = callTool(ctx, 'venue_info', { venue: key }, '读取场馆指南');
  const layoutPromise = callTool(ctx, 'get_venue_layout', { venue: key }, '读取场馆布局').catch(() => null);
  const [guide, layout] = await Promise.all([guidePromise, layoutPromise]);
  const record = venueRecord(guide);
  if (!isRecord(record) || Object.keys(record).length === 0) throw new Error('上游场馆数据不完整');
  const data = { ...record };
  if (isRecord(layout)) data.layout = layout;
  return { type: 'venue', data };
}

function dateOf(event) {
  const value = firstDefined(event, ['date', 'start', 'starts_at', 'start_time', 'datetime', 'when', 'local_date']);
  return typeof value === 'string' ? value.trim() : '';
}

function formatPrice(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return `$${value}`;
  if (typeof value === 'string') return value.trim();
  if (isRecord(value)) return formatPrice(firstDefined(value, ['amount', 'price', 'min', 'lowest', 'value']));
  return '';
}

function priceOf(event) {
  const value = firstDefined(event, ['lowest_price', 'min_price', 'price_from', 'lowest_all_in_price', 'price']);
  const formatted = formatPrice(value);
  return formatted ? `最低全包价 ${formatted}` : '';
}

function venueLabel(event) {
  const value = firstDefined(event, ['venue', 'venue_name', 'venueName', 'arena']);
  return nameOf(value) ?? '';
}

function toSearchResult(event) {
  const id = eventKey(event);
  if (!id) return null;
  const link = firstDefined(event, ['url', 'link', 'web_url', 'event_url']);
  const url = typeof link === 'string' ? link.trim() : '';
  const parts = [eventTitle(event), dateOf(event), venueLabel(event), priceOf(event), url].filter(Boolean);
  const text = parts.join(' · ').replace(/\s+/g, ' ').slice(0, 500);
  return { ref: `${ADAPTER_ID}@event=${encodeURIComponent(id)}`, text };
}

function searchLimit(options) {
  const raw = Number(options?.recallLimit);
  if (!Number.isFinite(raw) || raw <= 0) return 8;
  return Math.min(Math.floor(raw), 20);
}

export async function resolve(address, { signal, version }, ctx) {
  const parsed = parseAddress(address);
  if (parsed.type === 'event') return resolveEvent(ctx, parsed.value);
  return resolveVenue(ctx, parsed.value);
}

export const engine = {
  id: 'gateway.search:upfront-b24ecb15',
  group: 'gateway.search',
  name: 'upfront',
  displayName: 'UPFRONT 活动搜索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['Knicks', 'Olivia Rodrigo', 'Lumen Field']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const text = String(query ?? '').trim();
        if (!text) {
          return { ok: false, latencyMs: 0, error: { kind: 'api', message: '查询不能为空' } };
        }
        const payload = await callTool(
          ctx,
          'find_events',
          { query: text, limit: searchLimit(options) },
          '搜索活动'
        );
        const results = eventList(payload).filter(isRecord).map(toSearchResult).filter(Boolean);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || '搜索失败' }
        };
      }
    }
  }
};
