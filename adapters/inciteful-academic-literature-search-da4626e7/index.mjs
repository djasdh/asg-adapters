const ADAPTER = 'inciteful-academic-literature-search-da4626e7';
const ENGINE_ID = `gateway.search:${ADAPTER}`;
const MAX_SEARCH_LIMIT = 100;
const ARRAY_KEYS = ['papers', 'results', 'works', 'items'];

const isRecord = (value) => Boolean(value) && typeof value === 'object';

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  throw error;
}

function clean(value) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/\s+/g, ' ').trim();
}

function decodePart(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function bareDoi(value) {
  const text = clean(value);
  if (!text) return '';
  return text
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
    .replace(/^doi:\s*/i, '');
}

function normalizeId(raw) {
  const id = decodePart(String(raw)).trim().replace(/\/+$/, '');
  if (/^https?:\/\/(?:dx\.)?doi\.org\//i.test(id)) return bareDoi(id);
  if (/^https?:\/\/(?:www\.)?openalex\.org\//i.test(id)) {
    return id.replace(/^https?:\/\/(?:www\.)?openalex\.org\//i, '');
  }
  return id;
}

function paperRef(id) {
  return `${ADAPTER}@paper=${id}`;
}

function paperIdOf(paper) {
  if (!isRecord(paper)) return '';
  const doi = bareDoi(paper.doi);
  if (doi) return doi;
  const id = normalizeId(paper.id ?? '');
  if (id && /^https?:\/\/(?:dx\.)?doi\.org\//i.test(clean(paper.id))) return bareDoi(id);
  return id;
}

function unwrapPaper(item) {
  if (isRecord(item) && isRecord(item.paper)) return item.paper;
  return item;
}

function isPaperLike(value) {
  return isRecord(value) && ('title' in value || 'doi' in value || 'id' in value);
}

function arrayFrom(value) {
  if (!isRecord(value)) return null;
  for (const key of ARRAY_KEYS) {
    const found = value[key];
    if (Array.isArray(found)) return found;
  }
  return null;
}

function resultItems(value) {
  if (Array.isArray(value)) return value;
  if (!isRecord(value)) return [];
  const direct = arrayFrom(value);
  if (direct) return direct;
  if (isPaperLike(value)) return [value];
  return arrayFrom(value.data) ?? arrayFrom(value.result) ?? [];
}

function contentText(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  return parts
    .filter((part) => isRecord(part) && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function toolFailure(result) {
  const message = contentText(result) || '上游工具返回错误';
  const error = new Error(message);
  if (/not found|no (?:paper|work|record)|unknown (?:paper|work|id|doi)|invalid (?:paper|work|id|doi)/i.test(message)) {
    error.code = 'OBJECT_NOT_FOUND';
  } else if (/rate limit|too many requests/i.test(message)) {
    error.code = 'OBJECT_RATE_LIMITED';
  }
  return error;
}

function payloadOf(result) {
  if (result?.isError) throw toolFailure(result);
  if (result?.structuredContent !== null && result?.structuredContent !== undefined) {
    return result.structuredContent;
  }
  const text = contentText(result);
  if (!text) throw fail('上游返回空响应');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function callTool(tool, args, ctx) {
  const result = await ctx.mcp.call(tool, args);
  return payloadOf(result);
}

function authorNames(paper) {
  const raw = Array.isArray(paper.authors) ? paper.authors : Array.isArray(paper.author) ? paper.author : [];
  const names = raw
    .map((author) => clean(isRecord(author) ? author.name : author))
    .filter(Boolean);
  if (!names.length) return '';
  const suffix = names.length > 3 ? ' 等' : '';
  return `${names.slice(0, 3).join(', ')}${suffix}`;
}

function paperText(paper) {
  const p = isRecord(paper) ? paper : {};
  const title = clean(p.title) || paperIdOf(p) || '未命名文献';
  const year = clean(p.published_year ?? p.year);
  const journal = clean(p.journal);
  const doi = bareDoi(p.doi);
  const parts = [title, authorNames(p), year, journal, doi ? `DOI ${doi}` : ''];
  return parts.filter(Boolean).join(' · ');
}

function citationText(value) {
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) return value.map(citationText).filter(Boolean).join('\n').trim();
  if (!isRecord(value)) return '';
  for (const key of ['bibtex', 'ris', 'citation', 'citations', 'content', 'text', 'result']) {
    const text = citationText(value[key]);
    if (text) return text;
  }
  return '';
}

async function resolvePaper(rawPayload, ctx) {
  const id = normalizeId(rawPayload);
  if (!id) fail('缺少文献标识', 'OBJECT_INVALID_REF');
  const data = await callTool('get_papers', { paper_ids: [id] }, ctx);
  const item = resultItems(data)[0];
  if (!item) fail('未找到该文献', 'OBJECT_NOT_FOUND');
  return { type: 'paper', data: unwrapPaper(item) };
}

async function resolveCitation(rawPayload, ctx) {
  const match = /^(bibtex|ris):(.+)$/i.exec(rawPayload);
  if (!match) fail('引用地址应为 bibtex:<文献标识> 或 ris:<文献标识>', 'OBJECT_INVALID_REF');
  const format = match[1].toLowerCase();
  const paperId = normalizeId(match[2]);
  if (!paperId) fail('缺少文献标识', 'OBJECT_INVALID_REF');
  const data = await callTool('export_citations', { paper_ids: [paperId], format }, ctx);
  const citation = citationText(data);
  if (!citation) fail('上游未返回引用文本', 'OBJECT_NOT_FOUND');
  return {
    type: 'citation',
    data: { paperId, format, citation },
    links: {
      paper: { ref: paperRef(paperId), text: `对应文献 ${paperId}` }
    }
  };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string' || !address) fail('地址不能为空', 'OBJECT_INVALID_REF');
  const at = address.indexOf('=');
  if (at < 1 || at === address.length - 1) fail('未知地址格式', 'OBJECT_INVALID_REF');
  const kind = address.slice(0, at);
  const payload = address.slice(at + 1);
  if (kind === 'paper') return resolvePaper(payload, ctx);
  if (kind === 'citation') return resolveCitation(payload, ctx);
  fail('未知对象类型', 'OBJECT_INVALID_REF');
}

function searchLimit(value) {
  const limit = Number(value);
  if (!Number.isFinite(limit)) return 10;
  return Math.max(1, Math.min(MAX_SEARCH_LIMIT, Math.trunc(limit)));
}

function toSearchResult(item) {
  const paper = unwrapPaper(item);
  const id = paperIdOf(paper);
  if (!id) return null;
  return { ref: paperRef(id), text: paperText(paper) };
}

const delay = (started) => Date.now() - started;

export const engine = {
  id: ENGINE_ID,
  group: 'gateway.search',
  name: 'inciteful_academic_literature',
  displayName: 'Inciteful 文献检索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['deep learning citation graph', 'retrieval augmented generation']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const q = clean(query);
      if (!q) {
        return { ok: false, latencyMs: delay(started), error: { kind: 'api', message: '查询不能为空' } };
      }
      const limit = searchLimit(options?.recallLimit);
      try {
        const data = await callTool('search_literature', { query: q, limit }, ctx);
        const results = resultItems(data).map(toSearchResult).filter(Boolean).slice(0, limit);
        return { ok: true, latencyMs: delay(started), results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: delay(started),
          error: { kind: 'api', message: clean(error?.message) || '文献检索失败' }
        };
      }
    }
  }
};
