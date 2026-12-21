const ADAPTER_ID = 'arxiv-openalex-academic-search-8e9ce330';
const REF_PREFIX = `${ADAPTER_ID}@`;
const ENGINE_ID = `gateway.search:${ADAPTER_ID}`;
const SEARCH_SOURCE = 'arxiv_openalex_academic_search';
const EXTRACT_SOURCE = 'arxiv_openalex_web_extract';

const TITLE_KEYS = ['title', 'display_name', 'displayName', 'name'];
const PAPER_HINT_KEYS = [
  'doi', 'DOI', 'arxiv_id', 'arxivId', 'openalex_id', 'openalexId', 'id',
  'url', 'pdf_url', 'pdfUrl', 'abstract', 'summary', 'authors', 'author',
  'year', 'publication_year', 'publicationYear', 'published', 'citations',
  'citation_count', 'citationCount', 'cited_by_count', 'citedByCount'
];
const MARKDOWN_KEYS = [
  'markdown', 'content', 'text', 'clean_markdown', 'cleanMarkdown',
  'extracted_markdown', 'extractedMarkdown'
];
const INJECTION_KEYS = [
  'prompt_injection', 'promptInjection', 'injection', 'injectionWarning',
  'injection_warning', 'security', 'safety'
];
const ARXIV_ID = /^(?:\d{4}\.\d{4,5}|[a-z][a-z-]*(?:\.[a-z]{2})?\/\d{7})$/i;
const AUTH_HINT = /api[ _-]?key|unauthori[sz]ed|forbidden|quota|free (?:tier|calls)|daily limit|payment|401|403/i;

function objectError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function truncateText(value, max) {
  const text = oneLine(value);
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function pick(object, keys) {
  if (!object || typeof object !== 'object') return undefined;
  for (const key of keys) {
    const value = object[key];
    if (value != null && value !== '') return value;
  }
  return undefined;
}

function firstValue(values) {
  for (const value of values) {
    if (value) return value;
  }
  return null;
}

function textValue(value) {
  if (typeof value === 'string') return value.trim() || null;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

function intValue(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value);
  const text = textValue(value);
  if (!text) return null;
  const compact = text.replace(/,/g, '');
  if (/^-?\d+$/.test(compact)) return Number(compact);
  const year = /^(\d{4})-\d{2}-\d{2}/.exec(compact);
  return year ? Number(year[1]) : null;
}

function normalizeDoi(value) {
  let text = textValue(value);
  if (!text) return null;
  text = safeDecode(text).trim()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
    .replace(/^doi:\s*/i, '')
    .replace(/[.,;]+$/, '')
    .toLowerCase();
  return /^10\.\d{4,9}\/\S+$/.test(text) ? text : null;
}

function normalizeArxiv(value) {
  let text = textValue(value);
  if (!text) return null;
  text = safeDecode(text).trim()
    .replace(/^arxiv:\s*/i, '')
    .replace(/^https?:\/\/(?:export\.)?arxiv\.org\/(?:abs|pdf)\//i, '')
    .replace(/\.pdf$/i, '')
    .replace(/v\d+$/i, '')
    .toLowerCase();
  return ARXIV_ID.test(text) ? text : null;
}

function normalizeOpenAlex(value) {
  let text = textValue(value);
  if (!text) return null;
  text = safeDecode(text).trim()
    .replace(/^https?:\/\/(?:www\.)?openalex\.org\//i, '')
    .replace(/^openalex:/i, '')
    .toUpperCase();
  return /^W\d+$/.test(text) ? text : null;
}

function arxivFromDoi(doi) {
  const match = /^10\.48550\/arxiv\.(.+)$/i.exec(doi ?? '');
  return match ? normalizeArxiv(match[1]) : null;
}

function extractPaperIds(raw) {
  const id = pick(raw, ['id', 'paper_id', 'paperId', 'work_id', 'workId']);
  const url = pick(raw, ['url', 'link', 'landing_page_url', 'landingPageUrl', 'html_url', 'htmlUrl']);
  const pdf = pick(raw, [
    'pdf_url', 'pdfUrl', 'pdf_link', 'pdfLink', 'pdf', 'oa_url', 'oaUrl',
    'open_access_url', 'openAccessUrl', 'oa_pdf_url', 'oaPdfUrl'
  ]);
  const arxiv = firstValue([
    normalizeArxiv(pick(raw, ['arxiv_id', 'arxivId', 'arxiv', 'eprint', 'eprint_id', 'eprintId'])),
    normalizeArxiv(id),
    normalizeArxiv(url),
    normalizeArxiv(pdf)
  ]);
  const doi = firstValue([
    normalizeDoi(pick(raw, ['doi', 'DOI'])),
    normalizeDoi(id),
    normalizeDoi(url)
  ]);
  const openAlex = firstValue([
    normalizeOpenAlex(pick(raw, ['openalex_id', 'openalexId', 'openalex', 'work_id', 'workId'])),
    normalizeOpenAlex(id),
    normalizeOpenAlex(url)
  ]);
  return {
    arxiv: firstValue([arxiv, arxivFromDoi(doi)]),
    doi,
    openAlex
  };
}

function preferredIdentifier(ids) {
  if (ids.arxiv) return `arxiv:${ids.arxiv}`;
  if (ids.doi) return `doi:${ids.doi}`;
  if (ids.openAlex) return `openalex:${ids.openAlex}`;
  return null;
}

function authorName(item) {
  if (typeof item === 'string') return textValue(item);
  if (!item || typeof item !== 'object') return null;
  const direct = textValue(pick(item, ['name', 'display_name', 'displayName']));
  return direct || authorName(item.author);
}

function normalizeAuthors(value) {
  if (!value) return [];
  const list = Array.isArray(value) ? value : [value];
  return list.map(authorName).filter(Boolean);
}

function venueOf(raw) {
  const direct = textValue(pick(raw, [
    'venue', 'journal', 'journal_ref', 'journalRef', 'publication',
    'host_venue', 'hostVenue', 'publisher'
  ]));
  if (direct) return direct;
  const location = raw.primary_location ?? raw.primaryLocation ?? raw.host_venue;
  const source = location?.source ?? location;
  return textValue(pick(source, ['display_name', 'displayName', 'name']));
}

function landingUrl(raw, ids) {
  const direct = textValue(pick(raw, ['url', 'link', 'landing_page_url', 'landingPageUrl', 'html_url', 'htmlUrl']));
  if (direct) return direct;
  if (ids.arxiv) return `https://arxiv.org/abs/${ids.arxiv}`;
  if (ids.doi) return `https://doi.org/${ids.doi}`;
  if (ids.openAlex) return `https://openalex.org/${ids.openAlex}`;
  return null;
}

function pdfUrlOf(raw, ids) {
  const direct = textValue(pick(raw, [
    'pdf_url', 'pdfUrl', 'pdf_link', 'pdfLink', 'pdf', 'oa_url', 'oaUrl',
    'open_access_url', 'openAccessUrl', 'oa_pdf_url', 'oaPdfUrl'
  ]));
  if (direct) return direct;
  const location = raw.open_access ?? raw.openAccess ?? raw.best_oa_location ?? raw.bestOaLocation;
  const nested = textValue(pick(location, ['oa_url', 'oaUrl', 'pdf_url', 'pdfUrl']));
  if (nested) return nested;
  return ids.arxiv ? `https://arxiv.org/pdf/${ids.arxiv}` : null;
}

function paperFromRaw(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const title = textValue(pick(raw, TITLE_KEYS));
  if (!title) return null;
  const ids = extractPaperIds(raw);
  return {
    id: preferredIdentifier(ids),
    title,
    authors: normalizeAuthors(pick(raw, ['authors', 'author', 'creators', 'authorships'])),
    year: intValue(pick(raw, [
      'year', 'publication_year', 'publicationYear', 'published_year',
      'publishedYear', 'published', 'publication_date', 'publicationDate',
      'published_date', 'publishedDate'
    ])),
    abstract: textValue(pick(raw, ['abstract', 'summary', 'abstract_text', 'abstractText'])),
    citations: intValue(pick(raw, [
      'citations', 'citation_count', 'citationCount', 'cited_by_count',
      'citedByCount', 'cited_by'
    ])),
    venue: venueOf(raw),
    doi: ids.doi,
    arxivId: ids.arxiv,
    openAlexId: ids.openAlex,
    url: landingUrl(raw, ids),
    pdfUrl: pdfUrlOf(raw, ids)
  };
}

function isPaperLike(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  if (!textValue(pick(value, TITLE_KEYS))) return false;
  return PAPER_HINT_KEYS.some((key) => value[key] != null && value[key] !== '');
}

function collectPaperArrays(node, depth, out) {
  if (depth > 4) return;
  if (Array.isArray(node)) {
    if (node.some(isPaperLike)) out.push(node);
    else for (const item of node) collectPaperArrays(item, depth + 1, out);
    return;
  }
  if (!node || typeof node !== 'object') return;
  for (const value of Object.values(node)) collectPaperArrays(value, depth + 1, out);
}

function extractPapers(payload) {
  const arrays = [];
  collectPaperArrays(payload, 0, arrays);
  if (arrays.length === 0) return [];
  arrays.sort((left, right) => right.length - left.length);
  return arrays[0].map(paperFromRaw).filter(Boolean);
}

function extractJsonBlock(text) {
  const starts = [text.indexOf('{'), text.indexOf('[')].filter((index) => index >= 0);
  if (starts.length === 0) return null;
  const start = Math.min(...starts);
  const close = text[start] === '{' ? '}' : ']';
  const end = text.lastIndexOf(close);
  if (end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

function parseText(text) {
  const trimmed = String(text).trim();
  if (!trimmed) return '';
  try {
    return JSON.parse(trimmed);
  } catch {
    // 尝试处理代码围栏或前后附带说明的 JSON。
  }
  const unfenced = trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    return JSON.parse(unfenced);
  } catch {
    // 继续提取首个 JSON 块。
  }
  return extractJsonBlock(trimmed) ?? trimmed;
}

function contentText(result) {
  const content = result?.content;
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const item of content) {
    if (typeof item === 'string') {
      parts.push(item);
      continue;
    }
    if (item && typeof item.text === 'string') parts.push(item.text);
  }
  return parts.join('\n').trim();
}

function upstreamMessage(result) {
  const raw = oneLine(contentText(result));
  return raw ? raw.slice(0, 300) : '上游工具调用失败';
}

function upstreamCode(result) {
  return AUTH_HINT.test(oneLine(contentText(result))) ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR';
}

function parsePayload(result) {
  if (!result || typeof result !== 'object') {
    throw objectError('上游返回为空', 'UPSTREAM_INVALID_RESPONSE');
  }
  if (result.isError) throw objectError(upstreamMessage(result), upstreamCode(result));
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = contentText(result);
  if (!text) throw objectError('上游未返回内容', 'UPSTREAM_INVALID_RESPONSE');
  return parseText(text);
}

async function callSource(ctx, source, args) {
  const result = await ctx.mcp.call(source, args);
  return parsePayload(result);
}

function parsePaperTarget(address) {
  const match = /^paper=(.+)$/.exec(address);
  if (!match) throw objectError('未知的论文地址', 'OBJECT_INVALID_REF');
  const token = safeDecode(match[1]).trim();
  const colon = token.indexOf(':');
  if (colon < 1) throw objectError('论文标识缺少类型前缀', 'OBJECT_INVALID_REF');
  const scheme = token.slice(0, colon).toLowerCase();
  const raw = token.slice(colon + 1);
  let value = null;
  if (scheme === 'doi') value = normalizeDoi(raw);
  else if (scheme === 'arxiv') value = normalizeArxiv(raw);
  else if (scheme === 'openalex') value = normalizeOpenAlex(raw);
  if (!value) throw objectError('论文标识格式无效', 'OBJECT_INVALID_REF');
  return { scheme, value };
}

function matchesPaper(paper, target) {
  if (target.scheme === 'doi') return paper.doi === target.value;
  if (target.scheme === 'arxiv') return paper.arxivId === target.value;
  return paper.openAlexId === target.value;
}

async function resolvePaper(address, ctx) {
  const target = parsePaperTarget(address);
  const payload = await callSource(ctx, SEARCH_SOURCE, { query: target.value, limit: 15 });
  const papers = extractPapers(payload);
  const paper = papers.find((item) => matchesPaper(item, target));
  if (!paper) throw objectError('未找到匹配标识的论文', 'OBJECT_NOT_FOUND');
  return { type: 'paper', data: paper };
}

function isHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

function decodeUrlAddress(raw) {
  const text = raw.trim();
  return /^https?:\/\//i.test(text) ? text : safeDecode(text).trim();
}

function markdownOf(payload) {
  if (typeof payload === 'string') return payload.trim();
  if (!payload || typeof payload !== 'object') return '';
  return textValue(pick(payload, MARKDOWN_KEYS)) ?? '';
}

function documentObject(payload) {
  if (payload && typeof payload === 'object' && payload.data && typeof payload.data === 'object') {
    return payload.data;
  }
  return payload && typeof payload === 'object' ? payload : {};
}

function normalizeDocument(payload, requestedUrl) {
  const nested = documentObject(payload);
  const markdown = markdownOf(payload) || markdownOf(nested);
  if (!markdown) {
    throw objectError('网页提取结果为空或格式不受支持', 'UPSTREAM_INVALID_RESPONSE');
  }
  return {
    url: requestedUrl,
    title: textValue(pick(nested, ['title', 'name'])),
    markdown,
    injectionWarning: pick(nested, INJECTION_KEYS) ?? null
  };
}

async function resolveDocument(address, ctx) {
  const match = /^document=(.+)$/.exec(address);
  if (!match) throw objectError('未知的文档地址', 'OBJECT_INVALID_REF');
  const url = decodeUrlAddress(match[1]);
  if (!isHttpUrl(url)) throw objectError('文档地址必须是 HTTP(S) URL', 'OBJECT_INVALID_REF');
  const payload = await callSource(ctx, EXTRACT_SOURCE, { url, max_length: 12000 });
  return { type: 'document', data: normalizeDocument(payload, url) };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw objectError('地址必须是字符串', 'OBJECT_INVALID_REF');
  if (address.startsWith('paper=')) return resolvePaper(address, ctx);
  if (address.startsWith('document=')) return resolveDocument(address, ctx);
  throw objectError('未知地址', 'OBJECT_INVALID_REF');
}

function citationLabel(value) {
  if (value == null) return null;
  return `被引 ${value}`;
}

function paperLine(paper) {
  const authors = paper.authors.slice(0, 3).join(', ');
  const meta = [authors, paper.year, citationLabel(paper.citations), paper.id]
    .filter((part) => part != null && part !== '')
    .join('；');
  const abstract = truncateText(paper.abstract, 260);
  return truncateText([paper.title, meta, abstract].filter(Boolean).join(' — '), 700);
}

function buildResults(papers) {
  const results = [];
  for (const paper of papers) {
    if (!paper.id) continue;
    results.push({
      ref: `${REF_PREFIX}paper=${paper.id}`,
      text: paperLine(paper)
    });
  }
  return results;
}

function searchLimit(options) {
  const requested = Number(options?.recallLimit);
  if (!Number.isFinite(requested) || requested < 1) return 8;
  return Math.min(15, Math.trunc(requested));
}

async function runSearch(query, options, ctx) {
  const startedAt = Date.now();
  try {
    const text = oneLine(query);
    if (!text) throw objectError('查询不能为空', 'QUERY_INVALID');
    const payload = await callSource(ctx, SEARCH_SOURCE, {
      query: text,
      limit: searchLimit(options)
    });
    const results = buildResults(extractPapers(payload));
    return { ok: true, latencyMs: Date.now() - startedAt, results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: {
        kind: 'api',
        message: truncateText(error?.message ?? String(error), 300) || '检索失败'
      }
    };
  }
}

export const engine = {
  id: ENGINE_ID,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'arXiv / OpenAlex 论文检索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'test-time compute scaling reasoning LLMs',
        'zero knowledge proofs',
        'high-frequency market making order book imbalance'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    search: runSearch
  }
};
