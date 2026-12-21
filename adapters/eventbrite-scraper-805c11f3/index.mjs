const SOURCE = 'eventbrite_scraper_805c11f3_actor';
const ENGINE_ID = 'gateway.search:eventbrite-scraper-805c11f3';

const ITEM_KEYS = ['items', 'datasetItems', 'dataset_items', 'results', 'events', 'data'];
const PRICE_KEYS = ['ticketPrices', 'ticket_prices', 'prices', 'priceTiers', 'price_tiers', 'ticketTypes', 'ticket_types'];
const TICKET_KEYS = ['tickets', 'ticketTypes', 'ticket_types', 'ticketAvailability', 'ticket_availability', 'ticketTiers', 'ticket_tiers'];
const ID_KEYS = ['eventId', 'event_id', 'id', 'eid'];
const URL_KEYS = ['url', 'eventUrl', 'event_url', 'link', 'webUrl', 'web_url'];
const TITLE_KEYS = ['title', 'name', 'eventName', 'event_name'];
const VENUE_KEYS = ['venue', 'venueName', 'venue_name'];
const VENUE_NAME_KEYS = ['name', 'venueName', 'venue_name', 'title'];
const SUB_ID_KEYS = ['id', 'ticketId', 'ticket_id', 'priceId', 'price_id', 'sku', 'code'];
const LABEL_KEYS = ['name', 'title', 'label', 'type', 'displayName', 'display_name'];
const DATE_KEYS = ['startDate', 'start_date', 'start', 'date', 'startTime', 'start_time'];
const PRICE_TEXT_KEYS = ['price', 'ticketPrice', 'ticket_price', 'priceRange', 'price_range'];
const FENCE = /```(?:json)?\s*([\s\S]*?)```/i;

function fail(message, code, cause) {
  const error = new Error(message);
  error.code = code;
  if (cause !== undefined) error.cause = cause;
  return error;
}

function invalidRef() {
  return fail('地址格式无效', 'OBJECT_INVALID_REF');
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function firstString(value, keys) {
  if (!isRecord(value)) return '';
  for (const key of keys) {
    const item = value[key];
    if (typeof item === 'string' && item.trim()) return item.trim();
    if (typeof item === 'number' && Number.isFinite(item)) return String(item);
  }
  return '';
}

function isEventbriteUrl(value) {
  try {
    const url = new URL(String(value).trim());
    return (url.protocol === 'https:' || url.protocol === 'http:')
      && /(^|\.)eventbrite\.[a-z.]+$/i.test(url.hostname);
  } catch {
    return false;
  }
}

function normalizeSearchUrl(value) {
  if (!isEventbriteUrl(value)) {
    throw fail('需要一个 Eventbrite 搜索页 URL', 'OBJECT_INVALID_REF');
  }
  return new URL(String(value).trim()).href;
}

function eventUrl(event) {
  return firstString(event, URL_KEYS);
}

function idFromUrl(url) {
  const match = /-tickets-(\d+)(?:[/?#]|$)/.exec(url) || /\/e\/([^/?#]+)/.exec(url);
  return match ? match[1] : '';
}

function eventKey(event) {
  return firstString(event, ID_KEYS) || idFromUrl(eventUrl(event));
}

function eventTitle(event) {
  return firstString(event, TITLE_KEYS);
}

function venueName(venue) {
  if (isRecord(venue)) return firstString(venue, VENUE_NAME_KEYS);
  return typeof venue === 'string' ? venue.trim() : '';
}

function venueOf(event) {
  for (const key of VENUE_KEYS) {
    const value = event?.[key];
    if (isRecord(value) && Object.keys(value).length > 0) return value;
    if (typeof value === 'string' && value.trim()) return { name: value.trim() };
  }
  return null;
}

function pickList(event, keys) {
  for (const key of keys) {
    if (Array.isArray(event?.[key])) return event[key];
  }
  return [];
}

function asEntry(value) {
  return isRecord(value) ? value : { value };
}

function entriesFrom(event, primary, fallback) {
  const list = pickList(event, primary);
  return (list.length ? list : pickList(event, fallback)).filter(value => value != null).map(asEntry);
}

function priceEntries(event) {
  return entriesFrom(event, PRICE_KEYS, TICKET_KEYS);
}

function ticketEntries(event) {
  return entriesFrom(event, TICKET_KEYS, PRICE_KEYS);
}

function subKey(entry) {
  return firstString(entry, SUB_ID_KEYS);
}

function entryLabel(entry) {
  return firstString(entry, LABEL_KEYS);
}

function priceHint(entries) {
  return entries.slice(0, 3)
    .map(entry => firstString(entry, ['price', 'amount', 'formattedPrice', 'formatted_price', ...LABEL_KEYS]))
    .filter(Boolean)
    .join(' / ');
}

function summarizeEvent(event) {
  const parts = [
    eventTitle(event) || eventKey(event) || '未命名活动',
    firstString(event, DATE_KEYS),
    venueName(venueOf(event)),
    firstString(event, PRICE_TEXT_KEYS) || priceHint(priceEntries(event)),
  ].filter(Boolean);
  return parts.join(' | ').replace(/\s+/g, ' ').slice(0, 500);
}

function contentText(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  return blocks
    .filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n')
    .trim();
}

function tryJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function parseFence(text) {
  const match = FENCE.exec(text || '');
  return match ? tryJson(match[1]) : null;
}

function parseTextContent(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  for (const block of blocks) {
    if (block?.type !== 'text' || typeof block.text !== 'string') continue;
    const parsed = tryJson(block.text);
    if (parsed != null) return parsed;
  }
  return parseFence(contentText(result));
}

function pickItems(payload) {
  if (Array.isArray(payload)) return payload;
  if (!isRecord(payload)) return null;
  for (const key of ITEM_KEYS) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  for (const key of ITEM_KEYS) {
    const nested = pickItems(payload[key]);
    if (nested) return nested;
  }
  return null;
}

function isAuthText(text) {
  return /\b(401|403)\b|unauthori[sz]ed|forbidden|authentication|not authenticated|invalid.*token|token.*(invalid|missing|required)/i.test(text || '');
}

function errorDescription(error) {
  return [error?.status, error?.code, error?.message, error?.cause?.message]
    .filter(value => value != null)
    .join(' ');
}

function throwCallError(error) {
  if (isAuthText(errorDescription(error))) {
    throw fail('Apify 凭据缺失或无效', 'OBJECT_AUTH_REQUIRED', error);
  }
  throw fail(`调用上游 MCP 失败：${error?.message || '未知错误'}`, 'OBJECT_UPSTREAM_ERROR', error);
}

function throwResultError(result) {
  const message = contentText(result) || '上游 MCP 返回错误';
  if (isAuthText(message)) {
    throw fail(`Apify 凭据缺失或无效：${message.slice(0, 200)}`, 'OBJECT_AUTH_REQUIRED');
  }
  throw fail(`上游执行失败：${message.slice(0, 300)}`, 'OBJECT_UPSTREAM_ERROR');
}

function extractItems(result) {
  if (!isRecord(result)) throw fail('上游返回格式异常', 'OBJECT_UPSTREAM_ERROR');
  if (result.isError) throwResultError(result);
  const structured = pickItems(result.structuredContent);
  if (structured) return structured.filter(isRecord);
  const text = pickItems(parseTextContent(result));
  if (text) return text.filter(isRecord);
  throw fail('上游响应中未找到活动列表', 'OBJECT_UPSTREAM_ERROR');
}

async function callActor(ctx, searchUrl) {
  let result;
  try {
    result = await ctx.mcp.call(SOURCE, { searchUrls: [searchUrl] });
  } catch (error) {
    throwCallError(error);
  }
  return extractItems(result);
}

function encodePart(value) {
  return encodeURIComponent(String(value));
}

function encodeEventContext(context) {
  return `${encodePart(context.id)};${encodePart(context.q)}`;
}

function eventRef(context) {
  return `event=${encodeEventContext(context)}`;
}

function subRef(type, context, index, entry) {
  return `${type}=${encodeEventContext(context)};${encodePart(subKey(entry))};${index}`;
}

function decodeParts(raw) {
  try {
    return raw.split(';').map(decodeURIComponent);
  } catch {
    throw invalidRef();
  }
}

function withIndex(base, parts) {
  const index = Number(parts[3]);
  if (parts.length !== 4 || !Number.isInteger(index) || index < 0) throw invalidRef();
  return { ...base, key: parts[2] || '', index };
}

function decodeRef(address) {
  const match = /^(event|venue|price|ticket)=(.+)$/.exec(String(address || ''));
  if (!match) throw invalidRef();
  const parts = decodeParts(match[2]);
  const base = { type: match[1], id: parts[0], q: parts[1], key: '', index: -1 };
  if (!base.id || !base.q) throw invalidRef();
  if (base.type === 'price' || base.type === 'ticket') return withIndex(base, parts);
  if (parts.length !== 2) throw invalidRef();
  return base;
}

async function loadEvent(locator, ctx) {
  const q = normalizeSearchUrl(locator.q);
  const items = await callActor(ctx, q);
  const event = items.find(item => eventKey(item) === locator.id);
  if (!event) throw fail('未找到对应活动', 'OBJECT_NOT_FOUND');
  return { event, context: { id: locator.id, q } };
}

function link(ref, text) {
  return text ? { ref, text } : { ref };
}

function eventLinks(event, context) {
  const links = {};
  const venue = venueOf(event);
  if (venue) links.venue = link(`venue=${encodeEventContext(context)}`, venueName(venue));
  priceEntries(event).forEach((entry, index) => {
    links[`price_${index + 1}`] = link(subRef('price', context, index, entry), entryLabel(entry));
  });
  ticketEntries(event).forEach((entry, index) => {
    links[`ticket_${index + 1}`] = link(subRef('ticket', context, index, entry), entryLabel(entry));
  });
  return links;
}

function selectEntry(entries, locator) {
  if (locator.key) {
    const found = entries.find(entry => subKey(entry) === locator.key);
    if (found) return found;
    throw fail('关联的票务项已不存在', 'OBJECT_NOT_FOUND');
  }
  if (locator.index >= 0 && locator.index < entries.length) return entries[locator.index];
  throw fail('关联的票务项已不存在', 'OBJECT_NOT_FOUND');
}

function eventBackLink(locator, event, context) {
  return { event: link(eventRef(context), eventTitle(event) || locator.id) };
}

async function resolveVenue(locator, ctx) {
  const loaded = await loadEvent(locator, ctx);
  const venue = venueOf(loaded.event);
  if (!venue) throw fail('该活动没有场馆信息', 'OBJECT_NOT_FOUND');
  return {
    type: 'venue',
    data: venue,
    links: eventBackLink(locator, loaded.event, loaded.context),
  };
}

async function resolveEntry(locator, ctx) {
  const loaded = await loadEvent(locator, ctx);
  const entries = locator.type === 'price' ? priceEntries(loaded.event) : ticketEntries(loaded.event);
  const entry = selectEntry(entries, locator);
  return {
    type: locator.type,
    data: entry,
    links: eventBackLink(locator, loaded.event, loaded.context),
  };
}

export async function resolve(address, _options, ctx) {
  const locator = decodeRef(address);
  if (locator.type === 'event') {
    const loaded = await loadEvent(locator, ctx);
    return {
      type: 'event',
      data: loaded.event,
      links: eventLinks(loaded.event, loaded.context),
    };
  }
  if (locator.type === 'venue') return resolveVenue(locator, ctx);
  return resolveEntry(locator, ctx);
}

function recallLimit(options) {
  const value = Number(options?.recallLimit);
  return Number.isFinite(value) && value > 0 ? Math.min(Math.floor(value), 100) : 10;
}

function searchErrorKind(error) {
  if (error?.code === 'OBJECT_INVALID_REF') return 'validation';
  if (error?.code === 'OBJECT_AUTH_REQUIRED') return 'auth';
  return 'api';
}

export const engine = {
  id: ENGINE_ID,
  group: 'gateway.search',
  name: 'eventbrite',
  displayName: 'Eventbrite 活动搜索（Apify）',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['https://www.eventbrite.com/d/online/technology/'],
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = normalizeSearchUrl(query);
        const items = await callActor(ctx, q);
        const limit = recallLimit(options);
        const results = [];
        for (const event of items) {
          const id = eventKey(event);
          if (!id) continue;
          results.push({ ref: eventRef({ id, q }), text: summarizeEvent(event) });
          if (results.length >= limit) break;
        }
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: searchErrorKind(error),
            message: String(error?.message || error).slice(0, 300),
          },
        };
      }
    },
  },
};
