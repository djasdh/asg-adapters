const ADAPTER_ID = 'books-papers-7a9ffb85';
const DEFAULT_STYLE = 'apa';
const LIMIT = { min: 1, max: 50, fallback: 10 };
const LIST_KEYS = ['results', 'items', 'records', 'books', 'papers', 'works', 'data'];
const NEST_KEYS = new Set(['data', 'results', 'items', 'records', 'books', 'papers', 'works']);

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function sanitize(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function messageOf(error) {
  if (error && typeof error.message === 'string' && error.message.trim()) return error.message.trim();
  return String(error || '未知错误');
}

function textOf(result) {
  const content = result && result.content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function parseResult(result) {
  if (result && result.isError) {
    throw fail('UPSTREAM_ERROR', textOf(result) || '上游调用失败');
  }
  const structured = result && result.structuredContent;
  if (structured !== undefined && structured !== null) return structured;
  const text = textOf(result).trim();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function callUpstream(ctx, tool, args) {
  const result = await ctx.mcp.call(tool, args);
  return parseResult(result);
}

function firstDefined(obj, keys) {
  if (!isObject(obj)) return undefined;
  for (const key of keys) {
    const value = obj[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function recordField(record, keys) {
  const direct = firstDefined(record, keys);
  if (direct !== undefined) return direct;
  return firstDefined(isObject(record) ? record.metadata : undefined, keys);
}

function makeRef(kind, id) {
  return `${ADAPTER_ID}@${kind}=${id}`;
}

function kindFromText(text) {
  if (/paper|article|journal|doi|crossref|pubmed|arxiv|openalex/.test(text)) return 'paper';
  if (/book|libgen|edition|isbn/.test(text)) return 'book';
  return '';
}

function recordKind(record) {
  const explicit = kindFromText(sanitize(recordField(record, ['type', 'kind', 'mediaType', 'contentType'])).toLowerCase());
  if (explicit) return explicit;
  if (recordField(record, ['doi', 'DOI'])) return 'paper';
  if (recordField(record, ['md5', 'MD5', 'isbn', 'ISBN'])) return 'book';
  return kindFromText(sanitize(recordField(record, ['source', 'provider'])).toLowerCase());
}

function recordId(kind, record) {
  const keys = kind === 'paper'
    ? ['doi', 'DOI', 'id', 'paperId', 'identifier']
    : ['md5', 'MD5', 'isbn', 'ISBN', 'id', 'bookId', 'identifier'];
  const value = recordField(record, keys);
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number') return String(value);
  return '';
}

function authorName(author) {
  if (typeof author === 'string') return sanitize(author);
  if (!isObject(author)) return '';
  const full = [author.given, author.family].filter(Boolean).join(' ');
  const names = [author.name, author.fullName, author.displayName, full];
  return sanitize(names.find((name) => typeof name === 'string' && name.trim()) || '');
}

function authorsOf(record) {
  const raw = recordField(record, ['authors', 'author', 'creators', 'creator']);
  const list = Array.isArray(raw) ? raw : [raw];
  return list.map(authorName).filter(Boolean).slice(0, 5).join('; ');
}

function yearValue(raw) {
  if (typeof raw === 'number') return String(raw);
  if (!isObject(raw)) return raw;
  const parts = raw['date-parts'];
  if (Array.isArray(parts) && Array.isArray(parts[0]) && parts[0][0]) return parts[0][0];
  return raw.year || raw.value || '';
}

function yearOf(record) {
  const raw = recordField(record, ['year', 'publicationYear', 'issued', 'published', 'date', 'publishedDate']);
  const value = yearValue(raw);
  const match = /\b(1[5-9]\d{2}|20\d{2}|21\d{2})\b/.exec(String(value || ''));
  return match ? match[1] : '';
}

function searchText(record, kind, id) {
  const title = sanitize(recordField(record, ['title', 'name', 'displayTitle'])) || id;
  const authors = authorsOf(record);
  const year = yearOf(record);
  const source = sanitize(recordField(record, ['source', 'provider', 'venue', 'journal', 'publisher']));
  const label = kind === 'paper' ? '论文' : '图书';
  return sanitize([label, makeRef(kind, id), title, authors, year, source].filter(Boolean).join(' | '));
}

function candidateFromRecord(record) {
  if (!isObject(record)) return null;
  const kind = recordKind(record);
  const id = recordId(kind, record);
  if (!kind || !id) return null;
  return { ref: makeRef(kind, id), text: searchText(record, kind, id) };
}

function itemsAt(child, key, depth) {
  if (Array.isArray(child)) return child;
  if (!isObject(child)) return [];
  if (!NEST_KEYS.has(key)) return [];
  return collectItems(child, depth + 1);
}

function collectItems(value, depth = 0) {
  if (Array.isArray(value)) return value;
  if (!isObject(value)) return [];
  if (depth > 2) return [];
  return LIST_KEYS.flatMap((key) => itemsAt(value[key], key, depth));
}

function clampLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return LIMIT.fallback;
  return Math.min(Math.max(Math.floor(number), LIMIT.min), LIMIT.max);
}

function buildResults(items, limit) {
  const results = [];
  const seen = new Set();
  for (const record of items) {
    const candidate = candidateFromRecord(record);
    if (!candidate || seen.has(candidate.ref)) continue;
    seen.add(candidate.ref);
    results.push(candidate);
    if (results.length >= limit) break;
  }
  return results;
}

async function runSearch(query, options, ctx) {
  const started = Date.now();
  try {
    const text = sanitize(query);
    if (!text) throw fail('SEARCH_INVALID_QUERY', '查询不能为空');
    const limit = clampLimit(options && options.recallLimit);
    const raw = await callUpstream(ctx, 'search', { query: text, limit });
    const results = buildResults(collectItems(raw), limit);
    if (results.length === 0) throw fail('SEARCH_EMPTY', '上游未返回可定位的图书或论文');
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: messageOf(error) }
    };
  }
}

function parseCitation(value) {
  const at = value.indexOf(':');
  if (at < 0) return { kind: 'citation', id: value, style: DEFAULT_STYLE };
  const style = value.slice(0, at).trim();
  const id = value.slice(at + 1).trim();
  if (!/^[A-Za-z0-9_-]+$/.test(style) || !id) {
    throw fail('OBJECT_INVALID_REF', '引文地址格式应为 citation=<样式>:<标识>');
  }
  return { kind: 'citation', id, style };
}

function parseAddress(address) {
  const match = /^(book|paper|citation)=(.+)$/.exec(String(address || '').trim());
  if (!match) throw fail('OBJECT_INVALID_REF', '未知地址');
  const value = match[2].trim();
  if (!value) throw fail('OBJECT_INVALID_REF', '地址标识为空');
  if (match[1] === 'citation') return parseCitation(value);
  return { kind: match[1], id: value };
}

function unwrapDetails(raw, kind) {
  if (!isObject(raw)) return null;
  for (const key of [kind, 'item', 'result', 'data']) {
    if (isObject(raw[key])) return raw[key];
  }
  return raw;
}

function hasContent(data) {
  return isObject(data) && Object.keys(data).length > 0;
}

function looksLikeDoi(value) {
  return /^10\.\d{4,9}\//.test(String(value || ''));
}

function citationLink(data, target) {
  const own = looksLikeDoi(target.id) ? target.id : '';
  const doi = own || recordField(data, ['doi', 'DOI']);
  if (typeof doi !== 'string' || !doi.trim()) return null;
  return {
    ref: makeRef('citation', `${DEFAULT_STYLE}:${doi.trim()}`),
    text: 'APA 格式引文'
  };
}

async function resolveRecord(target, ctx) {
  const raw = await callUpstream(ctx, 'get_details', { id: target.id });
  const data = unwrapDetails(raw, target.kind);
  if (!hasContent(data)) throw fail('OBJECT_NOT_FOUND', '未找到指定对象');
  const copy = { ...data };
  const link = citationLink(copy, target);
  if (link) {
    copy.links = { ...(isObject(copy.links) ? copy.links : {}), citation: link };
  }
  return { type: target.kind, data: copy };
}

function findCitation(raw) {
  if (typeof raw === 'string') return raw;
  if (!isObject(raw)) return undefined;
  for (const key of ['citation', 'formatted', 'text', 'citations', 'results', 'items']) {
    const value = raw[key];
    if (Array.isArray(value) && value.length > 0) return value[0];
    if (typeof value === 'string' || isObject(value)) return value;
  }
  return raw;
}

function normalizeCitation(raw, target) {
  const found = findCitation(raw);
  let data;
  if (typeof found === 'string') {
    data = { identifier: target.id, style: target.style, citation: sanitize(found) };
  } else if (isObject(found)) {
    data = { ...found, identifier: target.id, style: target.style };
  } else if (isObject(raw)) {
    data = { ...raw, identifier: target.id, style: target.style };
  } else {
    throw fail('OBJECT_NOT_FOUND', '未返回可解析的引文');
  }
  if (!Object.keys(data).length) throw fail('OBJECT_NOT_FOUND', '未返回可解析的引文');
  return data;
}

async function resolveCitation(target, ctx) {
  const raw = await callUpstream(ctx, 'get_citations', { id: target.id, style: target.style });
  return { type: 'citation', data: normalizeCitation(raw, target) };
}

function classifyUpstream(error) {
  const message = messageOf(error);
  if (/auth|unauthor|credential|login|401|403/i.test(message)) {
    return fail('OBJECT_AUTH_REQUIRED', message);
  }
  if (/not found|no result|404|unknown identifier|does not exist/i.test(message)) {
    return fail('OBJECT_NOT_FOUND', message);
  }
  return fail('OBJECT_UPSTREAM_ERROR', message);
}

function asObjectError(error) {
  if (isObject(error) && typeof error.code === 'string' && error.code.startsWith('OBJECT_')) return error;
  return classifyUpstream(error);
}

export async function resolve(address, options, ctx) {
  try {
    const target = parseAddress(address);
    if (target.kind === 'citation') return await resolveCitation(target, ctx);
    return await resolveRecord(target, ctx);
  } catch (error) {
    throw asObjectError(error);
  }
}

export const engine = {
  id: 'gateway.search:books-papers-7a9ffb85',
  group: 'gateway.search',
  name: 'books-papers-7a9ffb85',
  displayName: '图书与论文检索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['deep learning', 'Introduction to Algorithms']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      return runSearch(query, options, ctx);
    }
  }
};
