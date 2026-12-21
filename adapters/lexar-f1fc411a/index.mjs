const ADAPTER = 'lexar-f1fc411a';
const MAX_QUERY = 2048;
const MAX_ID = 1024;
const PAGE_BYTES = 49152;

const AUTH_RE = /unauthori[sz]ed|forbidden|invalid[_-]?token|missing[_-]?token|oauth|authentication|login required|\b401\b|\b403\b/i;
const NOT_FOUND_RE = /not[ _-]?found|no such|unknown (?:id|document|node)|unresolved|does not exist|不存在|未找到/i;
const DOC_RE = {
  law: /^NL\/lov\/\d{4}-\d{2}-\d{2}-\d+$/,
  regulation: /^NL\/forskrift\/\d{4}-\d{2}-\d{2}-\d+$/,
};

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function authLike(message) {
  return AUTH_RE.test(message);
}

function notFoundLike(message) {
  return NOT_FOUND_RE.test(message);
}

function mapObjectError(error) {
  const message = error?.message || String(error);
  if (authLike(message)) return fail('OBJECT_AUTH_REQUIRED', '上游 Lexar 需要有效授权');
  if (notFoundLike(message)) return fail('OBJECT_NOT_FOUND', '未找到指定对象');
  return fail('OBJECT_READ_FAILED', message);
}

function decodeValue(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value) return value;
  }
  return '';
}

function textContent(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  for (const entry of content) {
    if (typeof entry?.text === 'string' && entry.text) return entry.text;
  }
  return '';
}

function parsePayload(result) {
  if (result?.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = textContent(result);
  if (!text) throw new Error('上游返回为空');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function callTool(tool, args, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    throw new Error(error?.message || String(error));
  }
  if (result?.isError) throw new Error(textContent(result) || '上游工具返回错误');
  return parsePayload(result);
}

function payloadArray(payload, keys) {
  if (Array.isArray(payload)) return payload;
  for (const key of keys) {
    if (Array.isArray(payload?.[key])) return payload[key];
  }
  return [];
}

function oneLine(value, limit = 1500) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

function forceLabel(value) {
  if (value === true) return 'in_force';
  if (value === false) return 'not_in_force';
  return '';
}

function searchRef(citation) {
  return `${ADAPTER}@citation=${encodeURIComponent(citation)}`;
}

function hitResult(hit) {
  const citation = firstString(hit?.citation);
  if (!citation) return null;
  const parts = [
    citation,
    firstString(hit?.title, hit?.short_title),
    firstString(hit?.heading_path),
    firstString(hit?.excerpt),
    forceLabel(hit?.in_force),
  ];
  return {
    ref: searchRef(citation),
    text: oneLine(parts.filter(Boolean).join(' | ')),
  };
}

function collectResults(hits, limit) {
  const results = [];
  const seen = new Set();
  for (const hit of hits) {
    const result = hitResult(hit);
    if (!result || seen.has(result.ref)) continue;
    seen.add(result.ref);
    results.push(result);
    if (results.length >= limit) break;
  }
  return results;
}

async function runSearch(query, options, ctx) {
  const started = Date.now();
  try {
    const text = typeof query === 'string' ? query.trim() : '';
    if (!text) throw new Error('查询不能为空');
    if (text.length > MAX_QUERY) throw new Error('查询过长');
    const payload = await callTool('search', { query: text, max_bytes: PAGE_BYTES }, ctx);
    const hits = payloadArray(payload, ['hits', 'results', 'items', 'blocks', 'provisions']);
    const requested = Number(options?.recallLimit);
    const limit = Number.isFinite(requested) && requested > 0 ? Math.min(Math.floor(requested), 50) : 10;
    const results = collectResults(hits, limit);
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: error?.message || String(error) },
    };
  }
}

export const engine = {
  id: 'gateway.search:lexar-f1fc411a',
  group: 'gateway.search',
  name: 'lexar-f1fc411a',
  displayName: 'Lexar 挪威法律',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'rett til ferie',
        'aml § 15-7',
        'arbeidsmiljøloven',
      ],
    },
  ],
  runtime: {
    kind: 'search',
    search(query, options, ctx) {
      return runSearch(query, options, ctx);
    },
  },
};

function parseWithCursor(address, prefix) {
  if (!address.startsWith(prefix)) throw fail('OBJECT_INVALID_REF', '未知地址');
  const rest = address.slice(prefix.length);
  const cut = rest.indexOf('&cursor=');
  const value = decodeValue(cut < 0 ? rest : rest.slice(0, cut));
  const cursor = cut < 0 ? '' : decodeValue(rest.slice(cut + 8));
  if (!value || value.length > MAX_ID) throw fail('OBJECT_INVALID_REF', '对象标识无效');
  return { value, cursor };
}

function nextCursor(data, current) {
  const candidate = firstString(data?.next_cursor, data?.nextCursor, data?.cursor);
  return candidate && candidate !== current ? candidate : '';
}

function deriveDoc(citation, data) {
  const match = /^(NL\/(?:lov|forskrift)\/\d{4}-\d{2}-\d{2}-\d+)(?:\/|$)/.exec(citation);
  if (match) return match[1];
  return firstString(data?.document_id, data?.documentId, data?.resolved?.document_id);
}

function docKind(doc) {
  for (const [kind, regex] of Object.entries(DOC_RE)) {
    if (regex.test(doc)) return kind;
  }
  return '';
}

function documentLink(citation, data) {
  const doc = deriveDoc(citation, data);
  const kind = docKind(doc);
  if (!kind) return null;
  return {
    kind,
    ref: `${ADAPTER}@${kind}=${encodeURIComponent(doc)}`,
  };
}

function citationLinks(citation, data, currentCursor) {
  const links = {};
  const owner = documentLink(citation, data);
  if (owner) {
    links[owner.kind] = {
      ref: owner.ref,
      text: owner.kind === 'law' ? '所属法律' : '所属中央法规',
    };
  }
  const next = nextCursor(data, currentCursor);
  if (next) {
    links.next = {
      ref: `${ADAPTER}@citation=${encodeURIComponent(citation)}&cursor=${encodeURIComponent(next)}`,
      text: '下一页',
    };
  }
  return links;
}

function withLinks(type, data, links) {
  return Object.keys(links).length ? { type, data, links } : { type, data };
}

async function readObject(args, ctx) {
  let data;
  try {
    data = await callTool('read', args, ctx);
  } catch (error) {
    throw mapObjectError(error);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw fail('OBJECT_NOT_FOUND', '上游未返回指定对象');
  }
  return data;
}

async function resolveCitation(address, ctx) {
  const parsed = parseWithCursor(address, 'citation=');
  const args = {
    id: parsed.value,
    view: 'paragraphs',
    max_bytes: PAGE_BYTES,
  };
  if (parsed.cursor) args.cursor = parsed.cursor;
  const data = await readObject(args, ctx);
  const links = citationLinks(parsed.value, data, parsed.cursor);
  return withLinks('citation', data, links);
}

async function resolveDocument(address, prefix, kind, ctx) {
  const doc = decodeValue(address.slice(prefix.length));
  if (!DOC_RE[kind].test(doc)) throw fail('OBJECT_INVALID_REF', '文档标识无效');
  const data = await readObject({
    id: doc,
    view: 'metadata',
    max_bytes: PAGE_BYTES,
  }, ctx);
  return { type: kind, data };
}

export async function resolve(address, _meta, ctx) {
  if (typeof address !== 'string') throw fail('OBJECT_INVALID_REF', '未知地址');
  if (address.startsWith('citation=')) return resolveCitation(address, ctx);
  if (address.startsWith('law=')) return resolveDocument(address, 'law=', 'law', ctx);
  if (address.startsWith('regulation=')) return resolveDocument(address, 'regulation=', 'regulation', ctx);
  throw fail('OBJECT_INVALID_REF', '未知地址');
}
