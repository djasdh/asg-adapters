const ADAPTER = 'ttech-2a3ca34a';
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

function invalidRef() {
  throw Object.assign(new Error('对象地址无效'), { code: 'OBJECT_INVALID_REF' });
}

function decodePart(part) {
  try {
    return decodeURIComponent(part);
  } catch {
    return invalidRef();
  }
}

function readFields(address, type, allowed) {
  const prefix = `${type}=`;
  if (typeof address !== 'string' || !address.startsWith(prefix)) invalidRef();
  const parts = address.slice(prefix.length).split(';');
  const first = parts.shift();
  if (!first) invalidRef();
  const fields = { [allowed[0]]: decodePart(first) };
  for (const part of parts) {
    const at = part.indexOf('=');
    if (at <= 0) invalidRef();
    const key = part.slice(0, at);
    if (!allowed.includes(key) || Object.prototype.hasOwnProperty.call(fields, key)) invalidRef();
    const value = decodePart(part.slice(at + 1));
    if (!value) invalidRef();
    fields[key] = value;
  }
  return fields;
}

function buildRef(type, first, extras = {}) {
  let out = `${ADAPTER}@${type}=${encodeURIComponent(first)}`;
  for (const [key, value] of Object.entries(extras)) {
    if (value) out += `;${key}=${encodeURIComponent(value)}`;
  }
  return out;
}

function textBlock(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n')
    .trim();
}

function parsePayload(result) {
  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object') return structured;
  const text = textBlock(result);
  if (!text) throw Object.assign(new Error('上游返回空响应'), { code: 'OBJECT_READ_FAILED' });
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function readableObject(result) {
  const data = parsePayload(result);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw Object.assign(new Error('上游返回的数据不是对象'), { code: 'OBJECT_READ_FAILED' });
  }
  return data;
}

function upstreamMessage(error) {
  if (Array.isArray(error?.content)) {
    const text = error.content.map(block => block?.text || '').join(' ').trim();
    if (text) return text;
  }
  return error?.message ? String(error.message) : '上游工具调用失败';
}

function mapUpstreamError(error) {
  const message = upstreamMessage(error);
  const text = `${message} ${error?.code ?? ''}`;
  if (/oauth|unauthor|not authori|sign[ -]?in|login|authentication|\b401\b|AUTH_REQUIRED/i.test(text)) {
    return Object.assign(new Error(message), { code: 'OBJECT_AUTH_REQUIRED' });
  }
  if (/not found|no such|不存在|\b404\b/i.test(text)) {
    return Object.assign(new Error(message), { code: 'OBJECT_NOT_FOUND' });
  }
  return Object.assign(new Error(message), { code: 'OBJECT_READ_FAILED' });
}

async function callTool(tool, args, signal, ctx) {
  let result;
  try {
    result = signal ? await ctx.mcp.call(tool, args, { signal }) : await ctx.mcp.call(tool, args);
  } catch (error) {
    throw mapUpstreamError(error);
  }
  if (result?.isError) throw mapUpstreamError(result);
  return result;
}

async function readTool(tool, args, signal, ctx) {
  const result = await callTool(tool, args, signal, ctx);
  return readableObject(result);
}

function continuationOf(data) {
  return typeof data?.continuation === 'string' && data.continuation ? data.continuation : null;
}

function asVideoId(value) {
  return typeof value === 'string' && VIDEO_ID.test(value) ? value : null;
}

function videoIdFrom(value) {
  if (typeof value !== 'string') return null;
  if (VIDEO_ID.test(value)) return value;
  const patterns = [
    /[?&]v=([A-Za-z0-9_-]{11})/,
    /youtu\.be\/([A-Za-z0-9_-]{11})/,
    /\/shorts\/([A-Za-z0-9_-]{11})/,
    /\/embed\/([A-Za-z0-9_-]{11})/,
    /\/live\/([A-Za-z0-9_-]{11})/,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(value);
    if (match) return match[1];
  }
  return null;
}

function videoLinks(value) {
  const id = videoIdFrom(value);
  if (!id) return null;
  return {
    transcript: { ref: buildRef('transcript', id), text: '视频字幕/转录（上游默认语言）' },
    comments: { ref: buildRef('comments', id), text: '视频评论（上游默认排序）' },
  };
}

async function readVideo(address, signal, ctx) {
  const fields = readFields(address, 'video', ['id']);
  const data = await readTool('youtube_video', { id: fields.id }, signal, ctx);
  const links = videoLinks(fields.id);
  return links ? { type: 'video', data, links } : { type: 'video', data };
}

async function readChannel(address, signal, ctx) {
  const fields = readFields(address, 'channel', ['id', 'cursor']);
  const args = { id: fields.id };
  if (fields.cursor) args.cursor = fields.cursor;
  const data = await readTool('youtube_channel', args, signal, ctx);
  const next = continuationOf(data);
  if (!next) return { type: 'channel', data };
  return {
    type: 'channel',
    data,
    links: {
      next: { ref: buildRef('channel', fields.id, { cursor: next }), text: '下一页频道视频' },
    },
  };
}

async function readPlaylist(address, signal, ctx) {
  const fields = readFields(address, 'playlist', ['id', 'cursor']);
  const args = { id: fields.id };
  if (fields.cursor) args.cursor = fields.cursor;
  const data = await readTool('youtube_playlist', args, signal, ctx);
  const next = continuationOf(data);
  if (!next) return { type: 'playlist', data };
  return {
    type: 'playlist',
    data,
    links: {
      next: { ref: buildRef('playlist', fields.id, { cursor: next }), text: '下一页播放列表视频' },
    },
  };
}

async function readTranscript(address, signal, ctx) {
  const fields = readFields(address, 'transcript', ['id', 'lang']);
  const args = { id: fields.id };
  if (fields.lang) args.lang = fields.lang;
  const data = await readTool('youtube_transcript', args, signal, ctx);
  return { type: 'transcript', data };
}

async function readComments(address, signal, ctx) {
  const fields = readFields(address, 'comments', ['id', 'sort', 'cursor']);
  if (fields.sort && fields.sort !== 'top' && fields.sort !== 'newest') invalidRef();
  const args = { id: fields.id };
  if (fields.sort) args.sort_by = fields.sort;
  if (fields.cursor) args.cursor = fields.cursor;
  const data = await readTool('youtube_comments', args, signal, ctx);
  const next = continuationOf(data);
  if (!next) return { type: 'comments', data };
  const extra = { sort: fields.sort, cursor: next };
  return {
    type: 'comments',
    data,
    links: {
      next: { ref: buildRef('comments', fields.id, extra), text: '下一页评论' },
    },
  };
}

export async function resolve(address, { signal } = {}, ctx) {
  if (typeof address !== 'string') invalidRef();
  if (address.startsWith('video=')) return readVideo(address, signal, ctx);
  if (address.startsWith('channel=')) return readChannel(address, signal, ctx);
  if (address.startsWith('playlist=')) return readPlaylist(address, signal, ctx);
  if (address.startsWith('transcript=')) return readTranscript(address, signal, ctx);
  if (address.startsWith('comments=')) return readComments(address, signal, ctx);
  invalidRef();
}

function oneLine(value, maxLength = 240) {
  const text = String(value).replace(/\s+/g, ' ').trim();
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

function snippetOf(item) {
  return item.snippet && typeof item.snippet === 'object' ? item.snippet : {};
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value;
  }
  return '';
}

function idFromField(value) {
  const direct = asVideoId(value);
  if (direct) return direct;
  if (value && typeof value === 'object') return asVideoId(value.videoId);
  return null;
}

function itemUrl(item) {
  for (const value of [item.url, item.link, item.watchUrl]) {
    if (typeof value === 'string') return value;
  }
  return '';
}

function watchIdFromUrl(url) {
  const match = /[?&]v=([A-Za-z0-9_-]{11})/.exec(url);
  return match ? match[1] : null;
}

function candidateId(item) {
  for (const key of ['videoId', 'video_id', 'id']) {
    const id = idFromField(item[key]);
    if (id) return id;
  }
  return watchIdFromUrl(itemUrl(item));
}

function candidateText(item, id) {
  const snippet = snippetOf(item);
  const title = firstString(item.title, item.name, snippet.title);
  const desc = firstString(item.description, item.shortDescription, snippet.description);
  const parts = [];
  if (title) parts.push(oneLine(title, 140));
  if (desc) parts.push(oneLine(desc, 120));
  if (parts.length) return parts.join(' — ');
  return oneLine(JSON.stringify(item), 240) || `YouTube 视频 ${id}`;
}

function collectCandidates(node, depth, out) {
  if (depth > 5 || !node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) collectCandidates(item, depth + 1, out);
    return;
  }
  const id = candidateId(node);
  if (id) {
    out.push({ id, text: candidateText(node, id) });
    return;
  }
  for (const value of Object.values(node)) collectCandidates(value, depth + 1, out);
}

function toSearchResults(candidates, limit) {
  const seen = new Set();
  const results = [];
  for (const item of candidates) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    results.push({ ref: buildRef('video', item.id), text: item.text });
    if (results.length >= limit) break;
  }
  return results;
}

function limitOf(options) {
  const raw = Number(options?.recallLimit);
  if (!Number.isFinite(raw) || raw <= 0) return 10;
  return Math.min(50, Math.floor(raw));
}

async function runSearch(query, options, ctx) {
  const started = Date.now();
  try {
    const text = typeof query === 'string' ? query.trim() : '';
    if (!text) throw Object.assign(new Error('查询不能为空'), { code: 'SEARCH_INVALID_QUERY' });
    const result = await callTool('youtube_search', { query: text, type: 'video' }, options?.signal, ctx);
    const data = parsePayload(result);
    const candidates = [];
    collectCandidates(data, 0, candidates);
    const results = toSearchResults(candidates, limitOf(options));
    if (!results.length) throw new Error('上游搜索响应中未找到可定位的视频');
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: String(error?.message || '搜索失败') },
    };
  }
}

export const engine = {
  id: 'gateway.search:ttech-2a3ca34a',
  group: 'gateway.search',
  name: 'ttech-2a3ca34a',
  displayName: 'TTech YouTube 视频搜索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['YouTube Data API tutorial', 'DeepSeek R1 技术解读', 'live coding jazz'],
  }],
  runtime: {
    kind: 'search',
    search: runSearch,
  },
};
