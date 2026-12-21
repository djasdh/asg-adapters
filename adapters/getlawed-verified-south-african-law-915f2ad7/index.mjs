const ADAPTER_ID = 'getlawed-verified-south-african-law-915f2ad7';
const ENGINE_ID = 'gateway.search:getlawed-law';
const ENGINE_NAME = 'getlawed-law';
const TOOL_SEARCH = 'legal_library_search';
const TOOL_SECTION = 'legal_get_section';
const TOOL_VERIFY = 'legal_verify_citations';

const LIST_KEYS = ['results', 'items', 'hits', 'data', 'records', 'documents', 'matches', 'laws', 'sections', 'entries', 'rows', 'result'];
const ID_KEYS = ['id', 'document_id', 'documentId', 'doc_id', 'docId', 'chunk_id', 'section_id', 'sectionId', 'key', 'slug', 'identifier', 'uri'];
const TITLE_KEYS = ['title', 'name', 'heading', 'case_name', 'caseName', 'document_title', 'documentTitle', 'act_title', 'actTitle', 'label'];
const CITATION_KEYS = ['citation', 'cite', 'neutral_citation', 'neutralCitation', 'reference', 'ref', 'provision_citation'];
const SECTION_KEYS = ['section', 'section_number', 'sectionNumber', 'provision_number', 'provisionNumber', 'number', 'paragraph'];
const URL_KEYS = ['url', 'source_url', 'sourceUrl', 'official_url', 'officialUrl', 'link', 'href', 'permalink'];
const SNIPPET_KEYS = ['snippet', 'excerpt', 'summary', 'description', 'text', 'content', 'preview', 'provision_text'];
const TYPE_KEYS = ['type', 'doc_type', 'docType', 'category', 'kind', 'content_type'];
const LOOK_KEYS = ['title', 'name', 'citation', 'cite', 'snippet', 'excerpt', 'summary', 'text', 'content'];

function coded(message, code) {
  return Object.assign(new Error(message), { code });
}

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function oneLine(value, max = 600) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return max > 0 ? text.slice(0, max) : text;
}

function coalesce(...values) {
  for (const value of values) {
    if (value) return value;
  }
  return '';
}

function pick(obj, keys) {
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number') return String(value);
  }
  return '';
}

function norm(value) {
  return oneLine(value, 10000).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function parseMaybeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function resultText(res) {
  const content = res && res.content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function parsePayload(res) {
  if (res.structuredContent !== undefined && res.structuredContent !== null) {
    return res.structuredContent;
  }
  const text = resultText(res);
  return text ? parseMaybeJson(text) : '';
}

function resultErrorText(res) {
  if (!res) return '';
  const content = res.content;
  if (Array.isArray(content)) {
    return oneLine(content.map((part) => (part && typeof part.text === 'string' ? part.text : '')).join(' '), 400);
  }
  return oneLine(res.structuredContent ? JSON.stringify(res.structuredContent) : '', 400);
}

function classifyMessage(message, fallback) {
  const text = message.toLowerCase();
  if (/401|403|unauthorized|forbidden|auth|api[_ -]?key|bearer/.test(text)) return 'OBJECT_AUTH_REQUIRED';
  if (/not found|no such|404|unknown (id|record|document)/.test(text)) return 'OBJECT_NOT_FOUND';
  return fallback;
}

function wrapError(error, fallback) {
  const message = oneLine(error && error.message ? error.message : String(error || '上游读取失败'), 400);
  const existing = error && typeof error.code === 'string' ? error.code : '';
  const code = existing.startsWith('OBJECT_') ? existing : classifyMessage(message, fallback);
  return coded(message, code);
}

async function callUpstream(ctx, tool, args, signal) {
  let res;
  try {
    res = await ctx.mcp.call(tool, args, { signal });
  } catch (error) {
    throw wrapError(error, 'OBJECT_READ_FAILED');
  }
  if (!res || res.isError) {
    const message = resultErrorText(res) || `${tool} 调用失败`;
    throw wrapError(new Error(message), 'OBJECT_READ_FAILED');
  }
  return parsePayload(res);
}

function textBlocks(text) {
  const raw = String(text || '').trim();
  if (!raw) return [];
  const blocks = raw.split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean);
  if (blocks.length > 1) return blocks;
  return raw.split(/\r?\n/).map((part) => part.trim()).filter(Boolean);
}

function listFromObject(obj, depth) {
  for (const key of LIST_KEYS) {
    const value = obj[key];
    if (Array.isArray(value)) return value;
    if (isObject(value)) {
      const nested = firstList(value, depth + 1);
      if (nested) return nested;
    }
  }
  return null;
}

function firstList(obj, depth = 0) {
  if (Array.isArray(obj)) return obj;
  if (!isObject(obj) || depth > 2) return null;
  return listFromObject(obj, depth);
}

function looksLikeItem(obj) {
  for (const key of LOOK_KEYS) {
    if (typeof obj[key] === 'string' && obj[key].trim()) return true;
  }
  return false;
}

function extractItems(payload) {
  if (Array.isArray(payload)) return payload;
  if (typeof payload === 'string') return textBlocks(payload);
  if (!isObject(payload)) return [];
  const list = firstList(payload, 0);
  if (list) return list;
  return looksLikeItem(payload) ? [payload] : [];
}

function toCandidate(item) {
  if (typeof item === 'string') {
    const text = oneLine(item, 500);
    return text ? { id: '', title: text, citation: '', section: '', url: '', snippet: text, type: '', q: text } : null;
  }
  if (!isObject(item)) return null;
  const title = pick(item, TITLE_KEYS);
  const citation = pick(item, CITATION_KEYS);
  const section = pick(item, SECTION_KEYS);
  const id = pick(item, ID_KEYS);
  const url = pick(item, URL_KEYS);
  const snippet = oneLine(pick(item, SNIPPET_KEYS), 1000);
  const q = oneLine(coalesce(title, citation, snippet, id), 500);
  if (!q) return null;
  return { id, title, citation, section, url, snippet, type: pick(item, TYPE_KEYS), q };
}

function matchesQuery(candidate, query) {
  const target = norm(query);
  if (!target) return false;
  return norm(candidate.title) === target || norm(candidate.citation) === target || norm(candidate.q) === target;
}

function buildLawRef(candidate) {
  let ref = `${ADAPTER_ID}@law?q=${encodeURIComponent(candidate.q)}`;
  if (candidate.id) ref += `&id=${encodeURIComponent(candidate.id)}`;
  if (candidate.section) ref += `&s=${encodeURIComponent(candidate.section)}`;
  return ref;
}

function summaryFor(candidate) {
  const head = [
    candidate.title,
    candidate.citation && norm(candidate.citation) !== norm(candidate.title) ? candidate.citation : '',
    candidate.section ? `section ${candidate.section}` : '',
    candidate.type ? `[${candidate.type}]` : ''
  ].filter(Boolean);
  return oneLine([head.join(' — '), candidate.snippet, candidate.url].filter(Boolean).join(' — '), 600);
}

async function searchCandidates(ctx, query, signal) {
  const payload = await callUpstream(ctx, TOOL_SEARCH, { query }, signal);
  return extractItems(payload).map(toCandidate).filter(Boolean);
}

function parseLawAddress(address) {
  const match = /^law\?(.+)$/.exec(address);
  if (!match) throw coded('法律对象地址格式无效', 'OBJECT_INVALID_REF');
  const params = new URLSearchParams(match[1]);
  const q = oneLine(params.get('q'), 500);
  if (!q) throw coded('法律对象地址缺少 q 参数', 'OBJECT_INVALID_REF');
  return {
    q,
    id: oneLine(params.get('id'), 500),
    section: oneLine(params.get('s'), 100)
  };
}

function parseCitationAddress(address) {
  const match = /^citation\?(.+)$/.exec(address);
  if (!match) throw coded('引注对象地址格式无效', 'OBJECT_INVALID_REF');
  const text = oneLine(new URLSearchParams(match[1]).get('text'), 1000);
  if (!text) throw coded('引注对象地址缺少 text 参数', 'OBJECT_INVALID_REF');
  return text;
}

function selectCandidate(candidates, locator) {
  let matches = locator.id
    ? candidates.filter((item) => item.id === locator.id)
    : candidates.filter((item) => matchesQuery(item, locator.q));
  if (locator.section && matches.length !== 1) {
    const narrowed = matches.filter((item) => norm(item.section) === norm(locator.section));
    if (narrowed.length) matches = narrowed;
  }
  if (!matches.length) throw coded('官方库中未找到与引用精确匹配的法律对象', 'OBJECT_NOT_FOUND');
  if (matches.length > 1) throw coded('引用匹配到多个法律对象，请补充更精确的 id 或条文章节', 'OBJECT_AMBIGUOUS');
  return matches[0];
}

function sectionArgs(candidate, locator) {
  const args = {};
  if (candidate.id) args.id = candidate.id;
  const citation = candidate.citation || (candidate.id ? '' : locator.q);
  if (citation) args.citation = citation;
  if (!args.id && !args.citation) args.citation = locator.q;
  const section = candidate.section || locator.section;
  if (section) args.section = section;
  return args;
}

function asObject(payload) {
  if (isObject(payload)) return payload;
  if (Array.isArray(payload)) return { items: payload };
  return { text: typeof payload === 'string' ? payload : JSON.stringify(payload ?? null) };
}

async function resolveLaw(address, ctx, signal) {
  const locator = parseLawAddress(address);
  const candidates = await searchCandidates(ctx, locator.q, signal);
  const chosen = selectCandidate(candidates, locator);
  const payload = await callUpstream(ctx, TOOL_SECTION, sectionArgs(chosen, locator), signal);
  return { type: 'law', data: asObject(payload) };
}

async function resolveCitation(address, ctx, signal) {
  const text = parseCitationAddress(address);
  const payload = await callUpstream(ctx, TOOL_VERIFY, { text }, signal);
  return { type: 'citation', data: asObject(payload) };
}

export async function resolve(address, options, ctx) {
  const signal = options && options.signal;
  if (typeof address !== 'string') throw coded('对象地址必须为字符串', 'OBJECT_INVALID_REF');
  if (address.startsWith('law?')) return resolveLaw(address, ctx, signal);
  if (address.startsWith('citation?')) return resolveCitation(address, ctx, signal);
  throw coded(`未知对象地址：${oneLine(address, 120)}`, 'OBJECT_INVALID_REF');
}

export const engine = {
  id: ENGINE_ID,
  group: 'gateway.search',
  name: ENGINE_NAME,
  displayName: 'GetLawED 南非法律',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'Constitution of the Republic of South Africa section 27',
        'S v Makwanyane 1995 (3) SA 391 (CC)'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const q = oneLine(query, 500);
      if (!q) return { ok: false, latencyMs: 0, error: { kind: 'api', message: '查询不能为空' } };
      try {
        const candidates = await searchCandidates(ctx, q, options && options.signal);
        const requested = Number(options && options.recallLimit);
        const limit = Math.max(1, Math.min(Number.isFinite(requested) && requested > 0 ? requested : 10, 50));
        const results = candidates.slice(0, limit).map((item) => ({
          ref: buildLawRef(item),
          text: summaryFor(item)
        }));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: oneLine(error && error.message ? error.message : '搜索失败', 400) }
        };
      }
    }
  }
};
