const ADAPTER = 'scoopkit-9c90654e';
const PAGE_LIMIT = 20;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function invalidRef() {
  return fail('未知或不支持的地址', 'OBJECT_INVALID_REF');
}

function oneLine(value, max = 300) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, max);
}

function textBlocks(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join(' ');
}

function upstreamError(message) {
  const text = oneLine(message, 500) || '上游调用失败';
  if (/(api[\s_-]*key|unauthori[sz]ed|forbidden|pro (?:key|tier|plan)|subscription|401|403)/i.test(text)) {
    return fail(text, 'OBJECT_AUTH_REQUIRED');
  }
  if (/(not[\s_-]*found|no such|404)/i.test(text)) {
    return fail(text, 'OBJECT_NOT_FOUND');
  }
  return fail(text);
}

function parseResult(result) {
  if (result && result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = textBlocks(result);
  if (!text) throw fail('上游返回内容为空');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游返回内容不是可解析的 JSON');
  }
}

async function callTool(ctx, name, args, signal) {
  if (signal && signal.aborted) throw fail('请求已取消', 'ABORT_ERR');
  let result;
  try {
    result = await ctx.mcp.call(name, args, signal ? { signal } : undefined);
  } catch (error) {
    if (error && (error.name === 'AbortError' || error.code === 'ABORT_ERR')) throw error;
    throw fail(`上游调用失败：${error && error.message ? error.message : String(error)}`);
  }
  if (result && result.isError) throw upstreamError(textBlocks(result));
  return parseResult(result);
}

function eventIdOf(event) {
  if (!event || typeof event !== 'object') return null;
  const id = event.event_id ?? event.id ?? event.eventId;
  return typeof id === 'string' && /^[A-Za-z0-9_.:-]+$/.test(id) ? id : null;
}

function requireEventId(event) {
  const id = eventIdOf(event);
  if (!id) throw fail('上游事件缺少可用的 event_id');
  return id;
}

function eventRef(id) {
  return `${ADAPTER}@event=${id}`;
}

function newsRef(cursor) {
  return `${ADAPTER}@news=after=${encodeURIComponent(cursor)}`;
}

function eventText(event, fallback) {
  const value = event && (event.title ?? event.headline ?? event.summary ?? event.description ?? event.name);
  return oneLine(value, 240) || fallback;
}

function extractEvents(data) {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.events)) return data.events;
  if (data && Array.isArray(data.items)) return data.items;
  throw fail('上游事件列表格式异常');
}

function cursorFrom(data, keys) {
  if (!data || typeof data !== 'object') return null;
  for (const key of keys) {
    const value = key.split('.').reduce((current, part) => (current == null ? undefined : current[part]), data);
    if (typeof value === 'string' && value) return value;
  }
  return null;
}

function nextCursorOf(data) {
  return cursorFrom(data, ['next_cursor', 'nextCursor', 'pagination.next_cursor', 'pagination.nextCursor']);
}

function prevCursorOf(data) {
  return cursorFrom(data, ['prev_cursor', 'previous_cursor', 'pagination.prev_cursor', 'pagination.previous_cursor']);
}

function collectionLinks(data, cursor) {
  const links = {};
  const next = nextCursorOf(data);
  if (next && next !== cursor) links.next = { ref: newsRef(next), text: '下一页' };
  const previous = prevCursorOf(data);
  if (previous && previous !== cursor && previous !== next) links.prev = { ref: newsRef(previous), text: '上一页' };
  return links;
}

async function resolveEvent(address, signal, ctx) {
  const match = /^event=(latest|[A-Za-z0-9_.:-]+)$/.exec(address);
  if (!match) throw invalidRef();
  let eventId = match[1];
  if (eventId === 'latest') {
    const listData = await callTool(ctx, 'scoopkit_list_events', { limit: 1 }, signal);
    const events = extractEvents(listData);
    if (!events.length) throw fail('当前没有可用事件', 'OBJECT_NOT_FOUND');
    eventId = requireEventId(events[0]);
  }
  const data = await callTool(ctx, 'scoopkit_get_event', { event_id: eventId }, signal);
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw fail('上游事件详情格式异常');
  const event = data.event && typeof data.event === 'object' ? data.event : data;
  const returnedId = eventIdOf(event);
  if (returnedId && returnedId !== eventId) throw fail('上游返回了不匹配的事件');
  return { type: 'event', data: event };
}

function decodeCursor(encoded) {
  try {
    const cursor = decodeURIComponent(encoded);
    if (!cursor) throw new Error('empty');
    return cursor;
  } catch {
    throw invalidRef();
  }
}

async function resolveNews(address, signal, ctx) {
  let cursor;
  if (address !== 'news=latest') {
    const match = /^news=after=(.+)$/.exec(address);
    if (!match) throw invalidRef();
    cursor = decodeCursor(match[1]);
  }
  const args = { limit: PAGE_LIMIT };
  if (cursor) args.cursor = cursor;
  const data = await callTool(ctx, 'scoopkit_list_events', args, signal);
  const events = extractEvents(data);
  const items = events.map((event) => {
    const id = requireEventId(event);
    return { ref: eventRef(id), text: eventText(event, id) };
  });
  return { type: 'collection', data: { items }, links: collectionLinks(data, cursor) };
}

export async function resolve(address, { signal } = {}, ctx) {
  if (typeof address !== 'string') throw invalidRef();
  if (address.startsWith('news=')) return resolveNews(address, signal, ctx);
  if (address.startsWith('event=')) return resolveEvent(address, signal, ctx);
  throw invalidRef();
}

function extractSearchItems(data) {
  if (Array.isArray(data)) return data;
  for (const key of ['results', 'events', 'items']) {
    if (data && Array.isArray(data[key])) return data[key];
  }
  throw fail('上游搜索结果格式异常');
}

function searchText(event, fallback) {
  const title = event && (event.title ?? event.headline ?? event.name);
  const summary = event && (event.summary ?? event.description ?? event.snippet ?? event.abstract);
  const combined = [title, summary].filter((part) => typeof part === 'string' && part.trim()).join(' — ');
  return oneLine(combined, 500) || fallback;
}

function searchLimit(recallLimit) {
  const value = Number(recallLimit);
  if (!Number.isFinite(value) || value <= 0) return 20;
  return Math.min(Math.floor(value), 50);
}

function toSearchResults(items) {
  const results = [];
  for (const item of items) {
    const event = item && item.event && typeof item.event === 'object' ? item.event : item;
    const id = eventIdOf(event);
    if (!id) continue;
    results.push({ ref: eventRef(id), text: searchText(event, id) });
  }
  return results;
}

export const engine = {
  id: 'gateway.search:scoopkit-9c90654e',
  group: 'gateway.search',
  name: 'scoopkit',
  displayName: 'Scoopkit 新闻搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['最近的 AI 模型发布', 'AI 公司融资事件']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        if (typeof query !== 'string' || !query.trim()) throw fail('查询词不能为空');
        const data = await callTool(
          ctx,
          'scoopkit_search',
          { q: query.trim(), limit: searchLimit(options && options.recallLimit) },
          options && options.signal
        );
        const results = toSearchResults(extractSearchItems(data));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error && error.message ? error.message : '搜索失败' }
        };
      }
    }
  }
};
