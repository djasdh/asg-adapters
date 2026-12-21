const ADAPTER = 'ai-reels-5b301b0b';

const ID_RE = {
  rel_: /^rel_[A-Za-z0-9_-]+$/,
  ast_: /^ast_[A-Za-z0-9_-]+$/,
  src_: /^src_[A-Za-z0-9_-]+$/,
};

const ROW_KEYS = ['reels', 'items', 'assets', 'results', 'data', 'library', 'videos', 'sources'];
const TEXT_KEYS = ['title', 'name', 'caption', 'label', 'description', 'status', 'id'];
const AUTH_RE = /401|unauthori[sz]ed|not signed in|sign[ -]?in|oauth|token (?:expired|invalid)/i;

function isRecord(value) {
  return Boolean(value) && typeof value === 'object';
}

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function oneLine(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

function firstRowArray(value, depth = 0) {
  if (Array.isArray(value)) return value;
  if (!isRecord(value) || depth > 4) return [];
  for (const key of ROW_KEYS) {
    const found = firstRowArray(value[key], depth + 1);
    if (found.length) return found;
  }
  for (const child of Object.values(value)) {
    const found = firstRowArray(child, depth + 1);
    if (found.length) return found;
  }
  return [];
}

function findPrefixed(value, prefix, depth = 0) {
  if (typeof value === 'string') {
    return value.startsWith(prefix) && value.length > prefix.length ? value : null;
  }
  if (!isRecord(value) || depth > 5) return null;
  for (const child of Object.values(value)) {
    const hit = findPrefixed(child, prefix, depth + 1);
    if (hit) return hit;
  }
  return null;
}

function textOf(value, fallback = '') {
  if (!isRecord(value)) return String(fallback || '');
  for (const key of TEXT_KEYS) {
    const field = value[key];
    if (typeof field === 'string' && field.trim()) return field.trim();
  }
  return String(fallback || '');
}

function makeRecord(type, id, row) {
  return {
    ref: `${ADAPTER}@${type}=${id}`,
    text: oneLine(textOf(row, id)),
  };
}

function toRecords(payload, type, prefix) {
  const rows = firstRowArray(payload);
  const records = [];
  for (const row of rows) {
    const id = findPrefixed(row, prefix);
    if (!id || !ID_RE[prefix].test(id)) continue;
    records.push(makeRecord(type, id, row));
  }
  return records;
}

function errorText(result) {
  if (Array.isArray(result?.content)) {
    const text = result.content
      .map((part) => (typeof part?.text === 'string' ? part.text : ''))
      .join(' ')
      .trim();
    if (text) return text;
  }
  return typeof result?.message === 'string' && result.message
    ? result.message
    : '上游工具返回错误';
}

function toolFailure(result) {
  const text = errorText(result);
  if (AUTH_RE.test(text)) {
    return fail('需要登录并授权 AI Reels 后才能读取', 'OBJECT_AUTH_REQUIRED');
  }
  return fail(`AI Reels 读取失败：${oneLine(text).slice(0, 300)}`, 'OBJECT_UPSTREAM_ERROR');
}

function readPayload(result) {
  if (result?.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = Array.isArray(result?.content)
    ? result.content.find((part) => part?.type === 'text' && typeof part.text === 'string')?.text
    : undefined;
  if (typeof text !== 'string' || !text.trim()) {
    throw fail('AI Reels 返回了无法解析的响应', 'OBJECT_UPSTREAM_ERROR');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw fail('AI Reels 返回的不是 JSON', 'OBJECT_UPSTREAM_ERROR');
  }
}

async function callJson(tool, args, ctx, signal) {
  const result = signal
    ? await ctx.mcp.call(tool, args, { signal })
    : await ctx.mcp.call(tool, args);
  if (result?.isError) throw toolFailure(result);
  return readPayload(result);
}

async function readReelLibrary(_match, options, ctx) {
  const payload = await callJson('list_reels', {}, ctx, options.signal);
  return { type: 'short-video', data: { items: toRecords(payload, 'short-video', 'rel_') } };
}

async function readReel(match, options, ctx) {
  const id = match[1];
  const item = await callJson('get_reel', { reel_id: id }, ctx, options.signal);
  return {
    type: 'short-video',
    data: {
      items: [makeRecord('short-video', id, item)],
      item,
    },
  };
}

async function readImageLibrary(_match, options, ctx) {
  const payload = await callJson('list_library', {}, ctx, options.signal);
  return { type: 'image', data: { items: toRecords(payload, 'image', 'ast_') } };
}

async function readImage(match, options, ctx) {
  const id = match[1];
  const payload = await callJson('list_library', {}, ctx, options.signal);
  const row = firstRowArray(payload).find((entry) => findPrefixed(entry, 'ast_') === id);
  if (!row) throw fail('素材库中未找到指定图片', 'OBJECT_NOT_FOUND');
  return {
    type: 'image',
    data: {
      items: [makeRecord('image', id, row)],
      item: row,
    },
  };
}

async function readVideo(match, options, ctx) {
  const id = match[1];
  const args = { source_id: id };
  if (match[2] !== undefined) args.from_seconds = Number(match[2]);
  const data = await callJson('get_source_video', args, ctx, options.signal);
  if (!isRecord(data)) throw fail('AI Reels 返回的源视频不是对象', 'OBJECT_UPSTREAM_ERROR');

  const links = {};
  const next = data.transcript_continues_at;
  if (next !== null && next !== undefined && next !== '') {
    links.next = {
      ref: `${ADAPTER}@video=${id}&from=${encodeURIComponent(String(next))}`,
      text: '继续读取后续转录',
    };
  }
  return Object.keys(links).length
    ? { type: 'video', data, links }
    : { type: 'video', data };
}

const ROUTES = [
  [/^short-video=library$/, readReelLibrary],
  [/^short-video=(rel_[A-Za-z0-9_-]+)$/, readReel],
  [/^image=library$/, readImageLibrary],
  [/^image=(ast_[A-Za-z0-9_-]+)$/, readImage],
  [/^video=(src_[A-Za-z0-9_-]+)(?:&from=([0-9]+(?:\.[0-9]+)?))?$/, readVideo],
];

export async function resolve(address, options = {}, ctx) {
  for (const [pattern, handler] of ROUTES) {
    const match = pattern.exec(address);
    if (match) return handler(match, options, ctx);
  }
  throw fail('未知的 AI Reels 对象地址', 'OBJECT_INVALID_REF');
}

function normalizeTerms(query) {
  return String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
}

function rowMatches(row, terms) {
  if (!terms.length) return true;
  const haystack = JSON.stringify(row).toLowerCase();
  return terms.every((term) => haystack.includes(term));
}

function searchLimit(raw) {
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return 10;
  return Math.min(Math.floor(value), 50);
}

function collectSearchResults(rows, terms, limit) {
  const results = [];
  for (const row of rows) {
    const id = findPrefixed(row, 'rel_');
    if (!id || !ID_RE.rel_.test(id) || !rowMatches(row, terms)) continue;
    results.push({
      ref: `${ADAPTER}@short-video=${id}`,
      text: oneLine(textOf(row, id)),
    });
    if (results.length >= limit) break;
  }
  return results;
}

async function runSearch(query, options, ctx) {
  const started = Date.now();
  try {
    const payload = await callJson('list_reels', {}, ctx, options?.signal);
    const results = collectSearchResults(
      firstRowArray(payload),
      normalizeTerms(query),
      searchLimit(options?.recallLimit),
    );
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: error?.message || 'AI Reels 搜索失败' },
    };
  }
}

export const engine = {
  id: 'gateway.search:ai-reels-5b301b0b',
  group: 'gateway.search',
  name: 'ai-reels-5b301b0b',
  displayName: 'AI Reels 作品库',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['product launch', 'podcast clip', 'bakery promo'],
    },
  ],
  runtime: {
    kind: 'search',
    search: runSearch,
  },
};
