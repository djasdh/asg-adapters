const ADAPTER_ID = 'tingdao-0221ec2f';

const LIST_KEYS = ['results', 'items', 'sermons', 'lessons', 'hits', 'records', 'data'];

const FIELDS = {
  title: ['title', 'name', 'lessonTitle', 'sermonTitle', 'subject'],
  speaker: ['speaker', 'preacher', 'teacher', 'pastor', 'author'],
  scripture: ['scripture', 'scriptureRef', 'scriptureReference', 'bibleReference', 'passage'],
  summary: ['snippet', 'summary', 'description', 'excerpt', 'quote', 'content'],
  id: ['id', 'lessonId', 'lesson_id', 'sermonId', 'sermon_id', 'uuid']
};

function clean(value) {
  if (value === null || value === undefined) return '';
  const text = typeof value === 'string' ? value : String(value);
  return text.replace(/\s+/g, ' ').trim();
}

function pick(object, keys) {
  if (!object || typeof object !== 'object') return '';
  for (const key of keys) {
    const value = object[key];
    if (value !== null && value !== undefined && value !== '') return value;
  }
  return '';
}

function textContent(result) {
  if (!result || !Array.isArray(result.content)) return '';
  const part = result.content.find(item => item && item.type === 'text' && typeof item.text === 'string');
  return part ? part.text : '';
}

function unwrap(result) {
  if (!result || result.isError) {
    throw new Error(clean(textContent(result)) || '上游调用失败');
  }
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = textContent(result);
  if (!text) throw new Error('上游未返回内容');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function collectionOf(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return [];
  for (const key of LIST_KEYS) {
    const value = data[key];
    if (Array.isArray(value)) return value;
    if (value && typeof value === 'object') {
      const nested = collectionOf(value);
      if (nested.length > 0) return nested;
    }
  }
  return [];
}

function formatItem(item) {
  if (typeof item === 'string') return clean(item).slice(0, 1000);
  if (!item || typeof item !== 'object') return '';
  const title = clean(pick(item, FIELDS.title));
  const speaker = clean(pick(item, FIELDS.speaker));
  const scripture = clean(pick(item, FIELDS.scripture));
  const summary = clean(pick(item, FIELDS.summary));
  const id = clean(pick(item, FIELDS.id));
  const parts = [title, speaker, scripture, summary].filter(Boolean);
  if (parts.length === 0) return clean(JSON.stringify(item)).slice(0, 1000);
  const prefix = id ? `[${id}] ` : '';
  return `${prefix}${parts.join(' · ')}`.slice(0, 1000);
}

function normalizeLimit(value) {
  if (!Number.isFinite(value)) return 10;
  return Math.min(Math.max(1, Math.floor(value)), 50);
}

function errorResult(started, error) {
  const message = clean(error && error.message ? error.message : error) || '搜索失败';
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: { kind: 'api', message: message.slice(0, 500) }
  };
}

export const engine = {
  id: 'gateway.search:tingdao-0221ec2f',
  group: 'gateway.search',
  name: 'tingdao-0221ec2f',
  displayName: 'TingDao 讲道搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['恩典', '饶恕', '约翰福音 3:16']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = clean(query);
        if (!q) return errorResult(started, new Error('查询不能为空'));

        const result = await ctx.mcp.call(
          'search_sermons',
          { query: q },
          { signal: options && options.signal }
        );
        const data = unwrap(result);
        const limit = normalizeLimit(options && options.recallLimit);
        const results = collectionOf(data)
          .map(formatItem)
          .filter(Boolean)
          .slice(0, limit)
          .map(text => ({ text }));

        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return errorResult(started, error);
      }
    }
  }
};

export const meta = { adapterId: ADAPTER_ID };
