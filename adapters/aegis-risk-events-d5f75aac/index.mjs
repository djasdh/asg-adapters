const ADAPTER_ID = 'aegis-risk-events-d5f75aac';

function adapterError(code, message, cause) {
  const error = new Error(message);
  error.code = code;
  if (cause) error.cause = cause;
  return error;
}

function scalar(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string') return '';
  return value.trim();
}

function pickText(object, keys) {
  if (!object || typeof object !== 'object') return '';
  for (const key of keys) {
    const value = scalar(object[key]);
    if (value) return value;
  }
  return '';
}

function upstreamErrorText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const textPart = content.find((part) => part && part.type === 'text' && typeof part.text === 'string');
  return textPart?.text || '上游工具返回错误';
}

function classifyError(error, notFound) {
  const message = String(error?.message || error || '上游调用失败');
  if (/401|403|unauthori[sz]ed|forbidden|auth(?:entication|orization)? required|api key|oauth/i.test(message)) {
    return adapterError('OBJECT_AUTH_REQUIRED', '需要有效的 AEGIS API Key 授权', error);
  }
  if (notFound && /404|not found|no such|不存在/i.test(message)) {
    return adapterError('OBJECT_NOT_FOUND', '事件不存在', error);
  }
  return adapterError('OBJECT_UPSTREAM_ERROR', message, error);
}

function parsePayload(result) {
  if (result && result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const content = Array.isArray(result?.content) ? result.content : [];
  const textPart = content.find((part) => part && part.type === 'text' && typeof part.text === 'string');
  if (!textPart || !textPart.text.trim()) {
    throw adapterError('OBJECT_UPSTREAM_ERROR', '上游未返回内容');
  }
  try {
    return JSON.parse(textPart.text);
  } catch (error) {
    throw adapterError('OBJECT_UPSTREAM_ERROR', '上游返回了无法解析的内容', error);
  }
}

async function callTool(ctx, tool, args, notFound) {
  let raw;
  try {
    raw = await ctx.mcp.call(tool, args);
  } catch (error) {
    throw classifyError(error, notFound);
  }
  if (raw?.isError) {
    throw classifyError(new Error(upstreamErrorText(raw)), notFound);
  }
  return parsePayload(raw);
}

function eventId(row) {
  if (!row || typeof row !== 'object') return '';
  const candidates = [row.event_id, row.eventId, row.id, row.uuid, row._id, row.event?.event_id, row.event?.id];
  for (const value of candidates) {
    const id = scalar(value);
    if (id) return id;
  }
  return '';
}

function placeText(row) {
  const value = row.place ?? row.location ?? row.where ?? row.country ?? row.city;
  if (typeof value === 'string') return value.trim();
  if (value && typeof value === 'object') {
    return pickText(value, ['name', 'label', 'title', 'city', 'country', 'address']);
  }
  return '';
}

function categoryText(row) {
  const value = row.category ?? row.categories ?? row.type;
  if (Array.isArray(value)) {
    return value
      .map((item) => (typeof item === 'string' ? item.trim() : pickText(item, ['name', 'slug', 'label', 'title'])))
      .filter(Boolean)
      .join(', ');
  }
  if (value && typeof value === 'object') {
    return pickText(value, ['name', 'slug', 'label', 'title']);
  }
  return scalar(value);
}

function formatText(row) {
  if (!row || typeof row !== 'object') return scalar(row);
  const summary = pickText(row, ['summary', 'description', 'text', 'title', 'headline', 'name', 'event']);
  const date = pickText(row, ['date', 'event_date', 'eventDate', 'occurred_at', 'occurredAt', 'published_at', 'publishedAt']);
  const parts = [date, placeText(row), categoryText(row), summary].filter(Boolean);
  const line = parts.join(' · ').replace(/\s+/g, ' ').trim();
  if (line) return line.slice(0, 600);
  try {
    return JSON.stringify(row).replace(/\s+/g, ' ').slice(0, 600);
  } catch {
    return '事件';
  }
}

function toRefRecord(row) {
  if (!row || typeof row !== 'object') return null;
  const nestedEvent = row.event && typeof row.event === 'object' && !Array.isArray(row.event) ? row.event : null;
  const base = nestedEvent ? Object.assign({}, nestedEvent, row) : row;
  const id = eventId(base);
  if (!id) return null;
  return {
    ref: `${ADAPTER_ID}@event=${encodeURIComponent(id)}`,
    text: formatText(base)
  };
}

function listRows(payload) {
  if (Array.isArray(payload)) return { rows: payload, next: '' };
  if (!payload || typeof payload !== 'object') return { rows: [], next: '' };
  const candidates = [payload.events, payload.items, payload.results, payload.data];
  const rows = candidates.find(Array.isArray) || [];
  const next = scalar(payload.next_cursor ?? payload.nextCursor ?? payload.next);
  return { rows, next };
}

function pageFrom(payload) {
  const { rows, next } = listRows(payload);
  return {
    items: rows.map(toRefRecord).filter(Boolean),
    next
  };
}

function fullRef(address) {
  return `${ADAPTER_ID}@${address}`;
}

function collectionAddress(query, cursor) {
  const params = new URLSearchParams();
  params.set('q', query);
  if (cursor) params.set('cursor', cursor);
  return `collection=events?${params.toString()}`;
}

function parseEventId(address) {
  const match = /^event=(.+)$/.exec(address);
  if (!match) throw adapterError('OBJECT_INVALID_REF', '未知事件地址');
  let id;
  try {
    id = decodeURIComponent(match[1]);
  } catch {
    throw adapterError('OBJECT_INVALID_REF', '事件地址编码无效');
  }
  if (!id.trim()) throw adapterError('OBJECT_INVALID_REF', '事件 ID 不能为空');
  return id.trim();
}

function parseCollection(address) {
  const match = /^collection=events(?:\?(.*))?$/.exec(address);
  if (!match) throw adapterError('OBJECT_INVALID_REF', '未知集合地址');
  const params = new URLSearchParams(match[1] || '');
  const query = (params.get('q') || '').trim();
  if (!query) throw adapterError('OBJECT_INVALID_REF', '集合地址需要 q 查询参数');
  return { query, cursor: (params.get('cursor') || '').trim() };
}

function unwrapEvent(payload) {
  if (payload && typeof payload === 'object' && !Array.isArray(payload)
      && payload.event && typeof payload.event === 'object' && !Array.isArray(payload.event)) {
    return payload.event;
  }
  return payload;
}

async function resolveEvent(address, ctx) {
  const id = parseEventId(address);
  const payload = await callTool(ctx, 'get_event', { event_id: id }, true);
  const data = unwrapEvent(payload);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw adapterError('OBJECT_NOT_FOUND', '事件不存在或上游未返回事件记录');
  }
  const returnedId = eventId(data);
  if (returnedId && returnedId !== id) {
    throw adapterError('OBJECT_NOT_FOUND', '上游返回的事件与请求不匹配');
  }
  return { type: 'event', data };
}

async function resolveCollection(address, ctx) {
  const { query, cursor } = parseCollection(address);
  const args = cursor ? { query, next_cursor: cursor } : { query };
  const payload = await callTool(ctx, 'search_events', args, false);
  const page = pageFrom(payload);
  const result = { type: 'collection', data: { items: page.items } };
  if (page.next) {
    result.links = {
      next: {
        ref: fullRef(collectionAddress(query, page.next)),
        text: '下一页'
      }
    };
  }
  return result;
}

export async function resolve(address, { signal, version }, ctx) {
  if (typeof address !== 'string') throw adapterError('OBJECT_INVALID_REF', '地址必须是字符串');
  if (address.startsWith('event=')) return resolveEvent(address, ctx);
  if (address.startsWith('collection=events')) return resolveCollection(address, ctx);
  throw adapterError('OBJECT_INVALID_REF', '未知地址');
}

function normalizeLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 10;
  return Math.min(Math.floor(number), 50);
}

async function collectResults(query, limit, ctx) {
  const results = [];
  let cursor = '';
  let pages = 0;
  while (results.length < limit && pages < 5) {
    const args = cursor ? { query, next_cursor: cursor } : { query };
    const payload = await callTool(ctx, 'search_events', args, false);
    const page = pageFrom(payload);
    const remaining = limit - results.length;
    results.push(...page.items.slice(0, remaining).map((item) => ({ ref: item.ref, text: item.text })));
    if (!page.next || page.next === cursor) break;
    cursor = page.next;
    pages += 1;
  }
  return results;
}

function explainError(error) {
  if (error?.code === 'OBJECT_AUTH_REQUIRED') return '需要有效的 AEGIS API Key 授权';
  return String(error?.message || '上游查询失败');
}

export const engine = {
  id: 'gateway.search:aegis-risk-events-d5f75aac',
  group: 'gateway.search',
  name: 'aegis-risk-events-d5f75aac',
  displayName: 'AEGIS 风险事件',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['protest near Paris', 'earthquake in Japan', 'port strike']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const text = typeof query === 'string' ? query.trim() : '';
      if (!text) {
        return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message: '查询词不能为空' } };
      }
      try {
        const results = await collectResults(text, normalizeLimit(options?.recallLimit), ctx);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: explainError(error) }
        };
      }
    }
  }
};
