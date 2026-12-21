const ADAPTER_ID = 'papers-by-ouroboros-apps-2ea8495c';

const SEARCH_PAPERS_SOURCE = 'papers_by_ouroboros_search_papers';
const GET_PAPER_SOURCE = 'papers_by_ouroboros_get_paper';
const FORMAT_CITATION_SOURCE = 'papers_by_ouroboros_format_citation';

const CITATION_STYLES = [
  { style: 'apa', label: 'APA' },
  { style: 'mla', label: 'MLA' },
  { style: 'chicago', label: 'Chicago' },
  { style: 'bibtex', label: 'BibTeX' }
];

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function invalidRef(message = '未知地址') {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function normalizeIdentifier(raw) {
  if (typeof raw !== 'string') throw invalidRef('论文标识符无效');
  const id = raw.trim();
  if (id.length < 2 || id.length > 300) throw invalidRef('论文标识符长度无效');
  return id;
}

function failure(message) {
  const text = String(message ?? '');
  if (/sign in|unauthori[sz]ed|forbidden|oauth|access token|trial|subscription|payment required|pro plan|\b401\b|\b403\b/i.test(text)) {
    return Object.assign(new Error(`需要登录 Papers 并具备有效试用或订阅：${text}`), {
      code: 'OBJECT_AUTH_REQUIRED'
    });
  }
  if (/not found|no (?:paper|record|work)|could not (?:find|resolve)|unable to (?:find|resolve)/i.test(text)) {
    return Object.assign(new Error(`未找到论文：${text}`), { code: 'OBJECT_NOT_FOUND' });
  }
  return new Error(`Papers 上游读取失败：${text}`);
}

function errorText(result) {
  const text = result?.content?.find?.((item) => item?.type === 'text')?.text;
  if (typeof text === 'string' && text.trim()) return text.trim();
  const data = isObject(result?.structuredContent) ? result.structuredContent.data : undefined;
  if (isObject(data) && typeof data.error === 'string') return data.error;
  return '上游返回错误';
}

function extractData(result) {
  const structured = result?.structuredContent;
  if (isObject(structured) && Object.prototype.hasOwnProperty.call(structured, 'data')) {
    return structured.data;
  }
  const text = result?.content?.find?.((item) => item?.type === 'text')?.text;
  if (typeof text !== 'string') throw new Error('Papers 返回了无法解析的响应');
  const parsed = JSON.parse(text);
  if (isObject(parsed) && Object.prototype.hasOwnProperty.call(parsed, 'data')) return parsed.data;
  return parsed;
}

async function callTool(source, args, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    throw failure(errorMessage(error));
  }
  if (result?.isError) throw failure(errorText(result));
  return extractData(result);
}

async function readPaper(id, ctx) {
  const data = await callTool(GET_PAPER_SOURCE, { identifier: id }, ctx);
  if (!isObject(data) || !isObject(data.paper) || typeof data.paper.title !== 'string' || !data.paper.title.trim()) {
    throw new Error('Papers 未返回有效的论文记录');
  }
  return data.paper;
}

async function readCitation(style, id, ctx) {
  const data = await callTool(FORMAT_CITATION_SOURCE, { identifier: id, style }, ctx);
  if (!isObject(data) || typeof data.citation !== 'string' || !data.citation.trim() || data.style !== style) {
    throw new Error('Papers 未返回有效的格式化引文');
  }
  return data;
}

function paperRef(id) {
  return `${ADAPTER_ID}@paper=${id}`;
}

function citationRef(style, id) {
  return `${ADAPTER_ID}@citation=${style}:${id}`;
}

function citationLinks(id) {
  const links = {};
  for (const { style, label } of CITATION_STYLES) {
    links[style] = {
      ref: citationRef(style, id),
      text: `${label} 格式引文`
    };
  }
  return links;
}

function citationPaperTitle(data) {
  const paper = isObject(data?.paper) ? data.paper : null;
  return paper && typeof paper.title === 'string' && paper.title.trim() ? paper.title : '查看论文';
}

export async function resolve(address, _options, ctx) {
  const paperMatch = /^paper=(.+)$/.exec(address);
  if (paperMatch) {
    const id = normalizeIdentifier(paperMatch[1]);
    const paper = await readPaper(id, ctx);
    return { type: 'paper', data: paper, links: citationLinks(id) };
  }

  const citationMatch = /^citation=(apa|mla|chicago|bibtex):(.+)$/.exec(address);
  if (citationMatch) {
    const style = citationMatch[1];
    const id = normalizeIdentifier(citationMatch[2]);
    const data = await readCitation(style, id, ctx);
    return {
      type: 'citation',
      data,
      links: {
        paper: {
          ref: paperRef(id),
          text: citationPaperTitle(data)
        }
      }
    };
  }

  throw invalidRef();
}

function oneLine(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

function fieldText(value, maxLength) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string') return '';
  const text = oneLine(value);
  return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
}

function firstString(values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim().length >= 2) return value.trim();
  }
  return null;
}

function chooseIdentifier(paper) {
  if (!isObject(paper)) return null;
  const ids = isObject(paper.identifiers) ? paper.identifiers : {};
  return firstString([
    ids.doi,
    ids.pmid,
    ids.arxiv,
    ids.arxiv_id,
    ids.openalex,
    ids.openalex_id,
    paper.doi,
    paper.pmid,
    paper.arxiv,
    paper.openalex
  ]);
}

function authorLine(authors) {
  if (!Array.isArray(authors)) return '';
  const names = authors.map((author) => (typeof author === 'string' ? author.trim() : '')).filter(Boolean);
  if (!names.length) return '';
  const shown = names.slice(0, 3).join(', ');
  return names.length > 3 ? `${shown} 等` : shown;
}

function paperText(paper) {
  if (!isObject(paper) || typeof paper.title !== 'string') return '';
  const parts = [
    oneLine(paper.title),
    authorLine(paper.authors),
    fieldText(paper.year, 12),
    fieldText(paper.venue, 80)
  ];
  const abstract = fieldText(paper.abstract, 240);
  if (abstract) parts.push(`摘要：${abstract}`);
  return oneLine(parts.filter(Boolean).join(' · '));
}

function getSearchItems(data) {
  if (Array.isArray(data)) return data;
  if (!isObject(data)) return [];
  for (const key of ['papers', 'results', 'works', 'items', 'hits']) {
    const value = data[key];
    if (Array.isArray(value)) return value;
  }
  return [];
}

function toResults(items, limit) {
  const results = [];
  for (const item of items) {
    if (results.length >= limit) break;
    const id = chooseIdentifier(item);
    if (!id) continue;
    const text = paperText(item);
    if (!text) continue;
    results.push({ ref: paperRef(id), text });
  }
  return results;
}

function searchLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 8;
  return Math.max(1, Math.min(20, Math.trunc(number)));
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: 'papers',
  displayName: 'Papers 学术论文搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['transformer attention mechanism 2017', 'deep learning review Nature']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      if (options?.signal?.aborted) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: '搜索已取消' }
        };
      }
      const limit = searchLimit(options?.recallLimit);
      try {
        const data = await callTool(SEARCH_PAPERS_SOURCE, { query, limit }, ctx);
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: toResults(getSearchItems(data), limit)
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: oneLine(errorMessage(error)).slice(0, 500) }
        };
      }
    }
  }
};
