const ADAPTER_ID = 'achriom-56d9d70a';

const OBJECT_MEDIA = Object.freeze({
  book: 'book',
  movie: 'movie',
  anime: 'anime',
  podcast: 'podcast',
  game: 'game',
  comic: 'manga'
});

const MEDIA_OBJECT = Object.freeze({
  book: 'book',
  movie: 'movie',
  anime: 'anime',
  podcast: 'podcast',
  game: 'game',
  manga: 'comic'
});

const SEARCH_MEDIA_TYPES = Object.freeze([
  'book',
  'movie',
  'anime',
  'podcast',
  'game',
  'manga'
]);

const MAX_TITLE_LENGTH = 500;
const DEFAULT_RECALL_LIMIT = 20;
const MAX_RECALL_LIMIT = 100;

const AUTH_RE = /unauthori[sz]ed|authentication|oauth|sign[ -]?in|login|access token|\b401\b/i;
const NOT_FOUND_RE = /not found|no (?:item|match|results?)|couldn'?t find|could not find|does not exist|\b404\b/i;

function objectError(message, code) {
  return Object.assign(new Error(message), { code });
}

function singleLine(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

function makeRef(objectType, title) {
  return `${ADAPTER_ID}@${objectType}=${encodeURIComponent(title.trim())}`;
}

function parseAddress(address) {
  if (typeof address !== 'string') return null;

  const separator = address.indexOf('=');
  if (separator <= 0) return null;

  const objectType = address.slice(0, separator);
  const media = OBJECT_MEDIA[objectType];
  if (!media) return null;

  let title;
  try {
    title = decodeURIComponent(address.slice(separator + 1)).trim();
  } catch {
    return null;
  }

  if (!title || title.length > MAX_TITLE_LENGTH) return null;
  return { objectType, media, title };
}

function extractText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function errorCodeFor(message) {
  if (AUTH_RE.test(message)) return 'OBJECT_AUTH_REQUIRED';
  if (NOT_FOUND_RE.test(message)) return 'OBJECT_NOT_FOUND';
  return 'OBJECT_UPSTREAM_ERROR';
}

function upstreamError(result) {
  const text = extractText(result) || '上游工具调用失败';
  const message = singleLine(text).slice(0, 300);
  return objectError(message, errorCodeFor(text));
}

function decodePayload(result) {
  if (!result || result.isError) throw upstreamError(result);

  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }

  const text = extractText(result);
  if (!text) return null;

  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function textItem(text, parsed) {
  if (NOT_FOUND_RE.test(text)) {
    throw objectError('未找到该媒体对象', 'OBJECT_NOT_FOUND');
  }
  return {
    title: parsed.title,
    media_type: parsed.media,
    details: text.trim()
  };
}

function parseItem(result, parsed) {
  const payload = decodePayload(result);
  if (payload === null) {
    throw objectError('未找到该媒体对象', 'OBJECT_NOT_FOUND');
  }
  if (typeof payload === 'string') return textItem(payload, parsed);
  if (typeof payload !== 'object' || Array.isArray(payload) || Object.keys(payload).length === 0) {
    throw objectError('上游返回的对象格式无效', 'OBJECT_INVALID_RESPONSE');
  }
  return payload;
}

function normalizeResolveError(error) {
  if (error && typeof error.code === 'string' && error.code.startsWith('OBJECT_')) {
    return error;
  }
  const message = singleLine(error?.message || '读取失败').slice(0, 300);
  return objectError(message, errorCodeFor(message));
}

export async function resolve(address, { signal }, ctx) {
  const parsed = parseAddress(address);
  if (!parsed) throw objectError('未知地址', 'OBJECT_INVALID_REF');
  if (signal?.aborted) throw objectError('读取已取消', 'OBJECT_UPSTREAM_ERROR');

  try {
    const result = await ctx.mcp.call('achriom_get_details', {
      media_type: parsed.media,
      title: parsed.title
    });
    const data = parseItem(result, parsed);
    return { type: parsed.objectType, data };
  } catch (error) {
    throw normalizeResolveError(error);
  }
}

function toSearchArray(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];

  for (const key of ['results', 'items', 'matches', 'data']) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  return [];
}

function candidateRecord(record) {
  if (typeof record === 'string') {
    return { title: record.trim(), record: {} };
  }
  if (!record || typeof record !== 'object') return null;

  const title = record.title ?? record.name;
  if (typeof title !== 'string' || !title.trim()) return null;
  return { title: title.trim(), record };
}

function candidateText(title, record) {
  const parts = [singleLine(title)];
  for (const key of ['creator', 'year', 'rating', 'status']) {
    const value = record[key];
    if ((typeof value === 'string' || typeof value === 'number') && singleLine(value)) {
      parts.push(singleLine(value));
    }
  }
  return parts.join(' · ').slice(0, 500);
}

function toCandidates(payload, media) {
  const objectType = MEDIA_OBJECT[media];
  const candidates = [];
  const seen = new Set();

  for (const raw of toSearchArray(payload)) {
    const candidate = candidateRecord(raw);
    if (!candidate) continue;

    const ref = makeRef(objectType, candidate.title);
    if (seen.has(ref)) continue;
    seen.add(ref);
    candidates.push({
      ref,
      text: candidateText(candidate.title, candidate.record)
    });
  }
  return candidates;
}

async function searchOne(media, query, ctx) {
  const result = await ctx.mcp.call('achriom_search', {
    media_type: media,
    query
  });
  return toCandidates(decodePayload(result), media);
}

function collectSearchGroups(settled) {
  const groups = [];
  let firstError = null;

  for (const outcome of settled) {
    if (outcome.status === 'fulfilled') {
      groups.push(outcome.value);
    } else if (!firstError) {
      firstError = outcome.reason;
    }
  }
  return { groups, firstError };
}

function normalizeLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return DEFAULT_RECALL_LIMIT;
  return Math.min(Math.floor(number), MAX_RECALL_LIMIT);
}

function interleave(groups, limit) {
  const results = [];
  let index = 0;

  while (results.length < limit) {
    let added = false;
    for (const group of groups) {
      if (index < group.length) {
        results.push(group[index]);
        added = true;
        if (results.length >= limit) break;
      }
    }
    if (!added) break;
    index += 1;
  }
  return results;
}

function searchFailure(startedAt, message) {
  return {
    ok: false,
    latencyMs: Date.now() - startedAt,
    error: {
      kind: 'api',
      message: singleLine(message).slice(0, 300) || '搜索失败'
    }
  };
}

async function runSearch(query, options, ctx) {
  const startedAt = Date.now();

  try {
    const text = typeof query === 'string' ? query.trim() : '';
    if (!text) return searchFailure(startedAt, '查询不能为空');
    if (options?.signal?.aborted) return searchFailure(startedAt, '查询已取消');

    const limit = normalizeLimit(options?.recallLimit);
    const settled = await Promise.allSettled(
      SEARCH_MEDIA_TYPES.map((media) => searchOne(media, text, ctx))
    );
    const { groups, firstError } = collectSearchGroups(settled);

    if (groups.length === 0 && firstError) throw firstError;
    if (options?.signal?.aborted) return searchFailure(startedAt, '查询已取消');

    return {
      ok: true,
      latencyMs: Date.now() - startedAt,
      results: interleave(groups, limit)
    };
  } catch (error) {
    return searchFailure(startedAt, error?.message || '搜索失败');
  }
}

export const engine = {
  id: 'gateway.search:achriom-56d9d70a',
  group: 'gateway.search',
  name: 'achriom-56d9d70a',
  displayName: 'Achriom 媒体库',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['Dune', 'science fiction']
  }],
  runtime: {
    kind: 'search',
    search: runSearch
  }
};
