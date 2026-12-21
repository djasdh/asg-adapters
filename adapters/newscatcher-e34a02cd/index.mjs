const ADAPTER_ID = 'newscatcher-e34a02cd';
const NEWS_ADDRESS = /^news=([A-Za-z0-9._~!'()*%-]+)$/;
const AUTH_RE = /unauthor|forbidden|auth|api[-_ ]?key|credential|401|403/i;
const NOT_FOUND_RE = /not found|404|no such|missing/i;
const KNOWN_CODES = new Set([
  'OBJECT_INVALID_REF',
  'OBJECT_NOT_FOUND',
  'OBJECT_AUTH_REQUIRED',
  'OBJECT_UPSTREAM_ERROR'
]);

function fail(code, message) {
  const error = new Error(message || code);
  error.code = code;
  return error;
}

function oneLine(value, max = 600) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? text.slice(0, max - 1) + '…' : text;
}

function isObject(value) {
  if (!value) return false;
  if (typeof value !== 'object') return false;
  return !Array.isArray(value);
}

function textOf(result) {
  const content = result && Array.isArray(result.content) ? result.content : [];
  return content
    .filter(block => block && block.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n');
}

function throwToolError(result) {
  const message = oneLine(textOf(result) || '上游工具返回错误', 500);
  if (AUTH_RE.test(message)) throw fail('OBJECT_AUTH_REQUIRED', message);
  if (NOT_FOUND_RE.test(message)) throw fail('OBJECT_NOT_FOUND', message);
  throw fail('OBJECT_UPSTREAM_ERROR', message);
}

function payloadOf(result) {
  if (!isObject(result)) throw fail('OBJECT_UPSTREAM_ERROR', '上游未返回结果');
  if (result.isError) throwToolError(result);
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = textOf(result).trim();
  if (!text) return null;
  try {
    const parsed = JSON.parse(text);
    if (parsed !== null) return parsed;
  } catch {
    // 非 JSON 文本按原始内容保留或交给文本提取器处理。
  }
  return { text };
}

function errorMessage(error) {
  const message = error instanceof Error ? error.message : String(error ?? '未知错误');
  return oneLine(message || '未知错误', 500);
}

function normalizeCallError(error) {
  if (KNOWN_CODES.has(error && error.code)) return error;
  const message = errorMessage(error);
  if (AUTH_RE.test(message)) return fail('OBJECT_AUTH_REQUIRED', message);
  if (NOT_FOUND_RE.test(message)) return fail('OBJECT_NOT_FOUND', message);
  return fail('OBJECT_UPSTREAM_ERROR', message);
}

function pick(object, keys) {
  for (const key of keys) {
    const value = object[key];
    if (typeof value === 'string') {
      if (value.trim()) return value.trim();
    } else if (typeof value === 'number') {
      return String(value);
    }
  }
  return '';
}

function hasAny(values) {
  return values.some(Boolean);
}

function rowFromObject(object) {
  if (!isObject(object)) return null;
  const id = pick(object, ['story_id', 'storyId']);
  if (!id) return null;
  const title = pick(object, ['title', 'headline', 'name']);
  const summary = pick(object, ['summary', 'description', 'snippet', 'excerpt']);
  const url = pick(object, ['url', 'link', 'story_url', 'article_url']);
  if (!hasAny([title, summary, url])) return null;
  const source = pick(object, ['source', 'publisher', 'domain', 'news_source']);
  const date = pick(object, ['published_at', 'publishedAt', 'date', 'published_date', 'first_published_at']);
  const parts = [title, summary, source, date, url].filter(Boolean);
  return { id, text: oneLine(parts.join(' — '), 900) };
}

function collectRows(node, rows) {
  if (!node) return;
  if (typeof node !== 'object') return;
  if (Array.isArray(node)) {
    node.forEach(item => collectRows(item, rows));
    return;
  }
  const row = rowFromObject(node);
  if (row) rows.push(row);
  Object.values(node).forEach(value => {
    if (typeof value === 'object') collectRows(value, rows);
  });
}

function linkIn(around) {
  const markdown = /\[([^\]]{1,300})\]\((https?:\/\/[^)\s]+)\)/.exec(around);
  if (markdown) return { title: markdown[1], url: markdown[2] };
  const plain = /https?:\/\/[^\s)]+/.exec(around);
  return { title: '', url: plain ? plain[0] : '' };
}

function tailAfter(around, token) {
  const start = around.indexOf(token);
  if (start < 0) return '';
  const lines = around.slice(start + token.length).split(/\n+/).map(line => oneLine(line));
  return lines.find(line => line && !/^story[_ ]?id/i.test(line)) ?? '';
}

function rowsFromText(text) {
  const rows = [];
  const pattern = /(?:story[_ ]?id|story id)\s*[:=]\s*["']?([A-Za-z0-9._~!'()*+-]{1,200})/gi;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    const start = Math.max(0, match.index - 300);
    const end = Math.min(text.length, match.index + 700);
    const around = text.slice(start, end);
    const link = linkIn(around);
    const tail = tailAfter(around, match[0]);
    const parts = [link.title, tail, link.url].filter(Boolean);
    if (parts.length > 0) {
      rows.push({ id: match[1], text: oneLine(parts.join(' — '), 900) });
    }
  }
  return rows;
}

function uniqueRows(rows) {
  const seen = new Set();
  const output = [];
  for (const row of rows) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    output.push(row);
  }
  return output;
}

function extractRows(payload) {
  const rows = [];
  if (typeof payload === 'string') {
    rows.push(...rowsFromText(payload));
  } else {
    collectRows(payload, rows);
  }
  if (rows.length === 0 && isObject(payload) && typeof payload.text === 'string') {
    rows.push(...rowsFromText(payload.text));
  }
  return uniqueRows(rows);
}

function hasEmptyList(payload) {
  if (!isObject(payload)) return false;
  return ['stories', 'results', 'items', 'articles']
    .some(key => Array.isArray(payload[key]) && payload[key].length === 0);
}

function resultLimit(options) {
  const value = Number(options ? options.recallLimit : NaN);
  if (!Number.isFinite(value)) return 10;
  if (value <= 0) return 10;
  return Math.min(Math.floor(value), 50);
}

function searchFailure(started, message) {
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: { kind: 'api', message: oneLine(message, 500) }
  };
}

async function searchNews(query, options, ctx) {
  const started = Date.now();
  try {
    const text = String(query ?? '').trim();
    if (!text) return searchFailure(started, '查询不能为空');
    const result = await ctx.mcp.call('newscatcher_search_news', {
      query: text,
      effort: 'medium'
    });
    const payload = payloadOf(result);
    const rows = extractRows(payload);
    if (rows.length === 0 && !hasEmptyList(payload)) {
      return searchFailure(started, '上游响应中未找到可引用的 story_id，无法生成故事地址');
    }
    const results = rows.slice(0, resultLimit(options)).map(row => ({
      ref: `${ADAPTER_ID}@news=${encodeURIComponent(row.id)}`,
      text: row.text
    }));
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return searchFailure(started, errorMessage(error));
  }
}

export async function resolve(address, { signal, version }, ctx) {
  const match = NEWS_ADDRESS.exec(String(address ?? ''));
  if (!match) throw fail('OBJECT_INVALID_REF', '未知地址，仅支持 news=<story_id>');
  let storyId;
  try {
    storyId = decodeURIComponent(match[1]);
  } catch {
    throw fail('OBJECT_INVALID_REF', 'story_id 编码无效');
  }
  if (!storyId) throw fail('OBJECT_INVALID_REF', 'story_id 不能为空');
  let result;
  try {
    result = await ctx.mcp.call('newscatcher_get_story', { story_id: storyId });
  } catch (error) {
    throw normalizeCallError(error);
  }
  const data = payloadOf(result);
  if (data === null) throw fail('OBJECT_NOT_FOUND', '上游未返回该故事内容');
  return { type: 'news', data };
}

export const engine = {
  id: 'gateway.search:newscatcher-e34a02cd',
  group: 'gateway.search',
  name: 'newscatcher',
  displayName: 'NewsCatcher 新闻搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'OpenAI 最新融资新闻',
        'semiconductor export controls latest news',
        '公司裁员 最新报道'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    search: searchNews
  }
};
