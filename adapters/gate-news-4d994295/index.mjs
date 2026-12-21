const ADAPTER_ID = 'gate-news-4d994295';
const LIST_KEYS = ['items', 'list', 'results', 'records', 'news', 'events', 'articles', 'feed', 'topics', 'data'];
const FIELD_KEYS = ['code', 'msg', 'message', 'success', 'data', 'result', 'request_id', 'trace_id'];

export const engine = {
  id: 'gateway.search:gate-news',
  group: 'gateway.search',
  name: 'gate-news',
  displayName: 'Gate 新闻资讯',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['BTC 最新消息', '以太坊 ETF 动态']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const text = oneLine(query, 500);
        if (!text) throw invalid('搜索关键词不能为空');
        const data = await callTool(ctx, 'news_feed_search_news', { query: text });
        const items = listOf(data);
        const limit = Math.max(1, Math.min(Number(options?.recallLimit) || 10, 50));
        const results = items.slice(0, limit).map((item) => ({
          ref: `${ADAPTER_ID}@news=${encodeText(text)}.${hash(identity(item))}`,
          text: itemText(item)
        }));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: oneLine(error?.message || String(error), 300) }
        };
      }
    }
  }
};

export async function resolve(address, { signal, version }, ctx) {
  const text = String(address || '');
  const news = /^news=([A-Za-z0-9_-]+)(?:\.([0-9a-f]{8}))?$/.exec(text);
  if (news) return readNews(news[1], news[2], ctx);

  const event = /^event=(latest|[A-Za-z0-9_-]+)$/.exec(text);
  if (event) return readEvent(event[1], ctx);

  throw invalid('未知地址');
}

async function readNews(encoded, expectedHash, ctx) {
  const query = decodeText(encoded);
  if (!query || query.length > 500) throw invalid('资讯查询为空或过长');

  const data = await callTool(ctx, 'news_feed_search_news', { query });
  const items = listOf(data);
  if (!expectedHash) return { type: 'news', data: { query, items } };

  const hit = items.find((item) => hash(identity(item)) === expectedHash);
  if (!hit) throw objectError('未找到指定资讯', 'OBJECT_NOT_FOUND');
  return { type: 'news', data: hit };
}

async function readEvent(token, ctx) {
  if (token === 'latest') {
    const data = await callTool(ctx, 'news_events_get_latest_events', {});
    return { type: 'event', data: { items: listOf(data).map(withEventRef) } };
  }

  const eventId = decodeText(token);
  if (!eventId) throw invalid('事件标识为空');
  const data = await callTool(ctx, 'news_events_get_event_detail', { event_id: eventId });
  const detail = eventDetail(data);
  if (!detail) throw objectError('未找到指定事件', 'OBJECT_NOT_FOUND');
  return { type: 'event', data: detail };
}

async function callTool(ctx, tool, args) {
  const response = await ctx.mcp.call(tool, args);
  if (response?.isError) {
    throw Object.assign(new Error(errorText(response) || `上游 ${tool} 返回错误`), { code: 'UPSTREAM_ERROR' });
  }
  const data = extract(response);
  if (data == null) {
    throw Object.assign(new Error(`上游 ${tool} 未返回数据`), { code: 'UPSTREAM_EMPTY' });
  }
  return data;
}

function extract(response) {
  if (response?.structuredContent != null) return response.structuredContent;
  if (Array.isArray(response?.content)) {
    for (const part of response.content) {
      if (part?.type !== 'text' || typeof part.text !== 'string') continue;
      const text = part.text.trim();
      if (!text) continue;
      try {
        return JSON.parse(text);
      } catch {
        return { text };
      }
    }
  }
  return response && typeof response === 'object' ? response : null;
}

function errorText(response) {
  if (typeof response?.content?.[0]?.text === 'string') return oneLine(response.content[0].text, 300);
  return oneLine(response?.message || '', 300);
}

function unwrap(value) {
  let current = value;
  for (let i = 0; i < 4; i += 1) {
    if (!current || typeof current !== 'object' || Array.isArray(current)) break;
    const keys = Object.keys(current);
    const envelope = keys.length > 0 && keys.every((key) => FIELD_KEYS.includes(key));
    if (!envelope) break;
    if ('data' in current) current = current.data;
    else if ('result' in current) current = current.result;
    else break;
  }
  return current;
}

function listOf(value) {
  const root = unwrap(value);
  const queue = [root];
  for (let step = 0; step < 20 && queue.length > 0; step += 1) {
    const current = queue.shift();
    if (Array.isArray(current)) return current;
    if (!current || typeof current !== 'object') continue;
    for (const key of LIST_KEYS) {
      if (Array.isArray(current[key])) return current[key];
    }
    for (const key of LIST_KEYS) {
      const next = current[key];
      if (next && typeof next === 'object' && !Array.isArray(next)) queue.push(next);
    }
  }
  return [];
}

function eventDetail(value) {
  const data = unwrap(value);
  if (Array.isArray(data)) return data[0] || null;
  if (data && typeof data === 'object' && data.event && typeof data.event === 'object') return data.event;
  return data && typeof data === 'object' ? data : null;
}

function withEventRef(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
  const id = field(item, ['event_id', 'id', 'eventId', 'uuid']);
  if (!id) return item;
  return { ...item, ref: `${ADAPTER_ID}@event=${encodeText(id)}` };
}

function itemText(item) {
  if (typeof item === 'string') return oneLine(item, 600);
  if (!item || typeof item !== 'object') return oneLine(String(item ?? ''), 600);

  const title = field(item, ['title', 'headline', 'name', 'subject']);
  const summary = field(item, ['summary', 'content', 'description', 'abstract', 'text', 'digest']);
  const source = field(item, ['source', 'author', 'site', 'platform']);
  const time = field(item, ['published_at', 'publish_time', 'time', 'created_at', 'date', 'timestamp']);
  const combined = [title, source, time, summary].filter(Boolean).join(' | ');
  return oneLine(combined || item, 600);
}

function identity(item) {
  if (typeof item === 'string') return item;
  const stable = field(item, [
    'id', 'news_id', 'article_id', 'uuid', 'url', 'link', 'title', 'headline', 'name',
    'summary', 'content', 'text'
  ]);
  return stable || oneLine(item, 800);
}

function field(object, keys) {
  if (!object || typeof object !== 'object') return '';
  for (const key of keys) {
    const value = object[key];
    if (value == null) continue;
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    if (typeof value === 'object') {
      const text = oneLine(value, 200);
      if (text && text !== '{}' && text !== '[]') return text;
    }
  }
  return '';
}

function oneLine(value, max = 400) {
  let text;
  if (typeof value === 'string') text = value;
  else {
    try {
      text = JSON.stringify(value);
    } catch {
      text = String(value);
    }
  }
  return String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function encodeText(text) {
  return Buffer.from(text, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function decodeText(encoded) {
  if (!encoded || !/^[A-Za-z0-9_-]+$/.test(encoded)) throw invalid('标识无法解码');
  return Buffer.from(encoded.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
}

function hash(text) {
  let value = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    value ^= text.charCodeAt(i);
    value = Math.imul(value, 16777619);
  }
  return (value >>> 0).toString(16).padStart(8, '0');
}

function invalid(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function objectError(message, code) {
  return Object.assign(new Error(message), { code });
}
