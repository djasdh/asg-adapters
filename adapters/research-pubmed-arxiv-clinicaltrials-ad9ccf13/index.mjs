const ADAPTER = 'research-pubmed-arxiv-clinicaltrials-ad9ccf13';
const PUBMED_SOURCE = 'research_pubmed_ad9ccf13';
const ARXIV_SOURCE = 'research_arxiv_ad9ccf13';

const PMID_KEYS = ['pmid', 'PMID', 'pubmedId', 'pubmed_id', 'uid'];
const ARXIV_KEYS = ['arxivId', 'arxiv_id', 'arxiv', 'id', 'ID'];
const ARXIV_ID = /^\d{4}\.\d{4,5}(?:v\d+)?$/i;

const CITATION_FIELDS = [
  ['标题', ['title', 'Title']],
  ['摘要', ['abstract', 'summary', 'Abstract']],
  ['作者', ['authors', 'Authors']],
  ['期刊', ['journal', 'Journal', 'source', 'venue']],
  ['日期', ['date', 'pubDate', 'publicationDate', 'published']],
  ['DOI', ['doi', 'DOI']]
];

const PAPER_FIELDS = [
  ['标题', ['title', 'Title']],
  ['摘要', ['abstract', 'summary', 'Abstract']],
  ['作者', ['authors', 'Authors']],
  ['分类', ['categories', 'primaryCategory', 'category']],
  ['日期', ['date', 'published', 'pubDate', 'updated']],
  ['PDF', ['pdfUrl', 'pdf_url', 'pdfLink', 'pdf']]
];

function compact(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function textContent(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const item = content.find(entry => entry?.type === 'text' && typeof entry.text === 'string');
  return item ? item.text : '';
}

function upstreamError(result) {
  const message = compact(textContent(result) || '上游调用失败').slice(0, 300);
  const auth = /401|403|unauthor|forbidden|apify token|bearer/i.test(message);
  return Object.assign(new Error(message), {
    code: auth ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UNAVAILABLE'
  });
}

function readPayload(result) {
  if (!result) throw new Error('上游未返回结果');
  if (result.isError) throw upstreamError(result);
  if (result.structuredContent != null) return result.structuredContent;
  const text = textContent(result);
  if (!text) throw new Error('上游响应为空');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('无法解析上游响应');
  }
}

function extractItems(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  for (const key of ['results', 'articles', 'papers', 'items', 'data']) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  return [];
}

async function callSearch(ctx, source, query) {
  const result = await ctx.mcp.call(source, { query });
  return extractItems(readPayload(result));
}

function first(object, keys) {
  for (const key of keys) {
    if (object?.[key] != null) return object[key];
  }
  return undefined;
}

function notFound(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_NOT_FOUND' });
}

function citationRef(id) {
  return `${ADAPTER}@citation=${id}`;
}

function cleanArxiv(value) {
  return compact(value).replace(/^arxiv:/i, '');
}

function normalizeArxiv(value) {
  return cleanArxiv(value).replace(/v\d+$/i, '');
}

function paperRef(id) {
  return `${ADAPTER}@paper=${cleanArxiv(id)}`;
}

function samePmid(item, id) {
  const value = first(item, PMID_KEYS);
  return value != null && compact(value) === id;
}

function sameArxiv(item, id) {
  const value = first(item, ARXIV_KEYS);
  return value != null && normalizeArxiv(value).toLowerCase() === normalizeArxiv(id).toLowerCase();
}

function formatAuthor(value) {
  if (value == null) return '';
  if (typeof value !== 'object') return compact(value);
  return compact(first(value, ['name', 'title', 'value', 'text']) ?? '');
}

function formatValue(value) {
  if (value == null) return '';
  if (Array.isArray(value)) {
    return value.slice(0, 5).map(formatAuthor).filter(Boolean).join(', ');
  }
  if (typeof value === 'object') return formatAuthor(value);
  return compact(value);
}

function summarize(item, fields) {
  const parts = fields
    .map(([label, keys]) => {
      const value = formatValue(first(item, keys));
      return value ? `${label}: ${value}` : '';
    })
    .filter(Boolean);
  return compact(parts.join('；') || JSON.stringify(item)).slice(0, 900);
}

function toCitation(item) {
  const value = first(item, PMID_KEYS);
  if (value == null) return null;
  const id = compact(value);
  if (!/^\d+$/.test(id)) return null;
  return { ref: citationRef(id), text: summarize(item, CITATION_FIELDS) };
}

function toPaper(item) {
  const value = first(item, ARXIV_KEYS);
  if (value == null) return null;
  const id = cleanArxiv(value);
  if (!ARXIV_ID.test(id)) return null;
  return { ref: paperRef(id), text: summarize(item, PAPER_FIELDS) };
}

async function resolveCitation(id, ctx) {
  const items = await callSearch(ctx, PUBMED_SOURCE, `${id}[pmid]`);
  const hit = items.find(item => samePmid(item, id));
  if (!hit) throw notFound(`未找到 PMID ${id} 对应的 PubMed 文献`);
  return { type: 'citation', data: hit };
}

async function resolvePaper(id, ctx) {
  const items = await callSearch(ctx, ARXIV_SOURCE, `id:${cleanArxiv(id)}`);
  const hit = items.find(item => sameArxiv(item, id));
  if (!hit) throw notFound(`未找到 arXiv ${id} 对应的预印本`);
  return { type: 'paper', data: hit };
}

export async function resolve(address, { signal, version }, ctx) {
  let match = /^citation=(\d{1,9})$/.exec(address);
  if (match) return resolveCitation(match[1], ctx);
  match = /^paper=(.+)$/.exec(address);
  if (match && ARXIV_ID.test(cleanArxiv(match[1]))) return resolvePaper(match[1], ctx);
  throw Object.assign(new Error('未知地址'), { code: 'OBJECT_INVALID_REF' });
}

function recallLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 10;
  return Math.min(50, Math.floor(number));
}

async function collectRows(source, mapper, query, ctx) {
  try {
    const items = await callSearch(ctx, source, query);
    return { ok: true, rows: items.map(mapper).filter(Boolean) };
  } catch (error) {
    return { ok: false, message: compact(error?.message || '上游检索失败') };
  }
}

export const engine = {
  id: `gateway.search:${ADAPTER}`,
  group: 'gateway.search',
  name: 'research-pubmed-arxiv',
  displayName: '科研文献检索（PubMed / arXiv）',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'semaglutide cardiovascular outcomes',
        'retrieval augmented generation evaluation',
        'au:Jumper[pmid] AND AlphaFold'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const text = compact(query);
      if (!text) {
        return { ok: false, latencyMs: 0, error: { kind: 'input', message: '查询不能为空' } };
      }
      const limit = recallLimit(options?.recallLimit);
      const [pubmed, arxiv] = await Promise.all([
        collectRows(PUBMED_SOURCE, toCitation, text, ctx),
        collectRows(ARXIV_SOURCE, toPaper, text, ctx)
      ]);
      const latencyMs = Date.now() - started;
      if (!pubmed.ok && !arxiv.ok) {
        return {
          ok: false,
          latencyMs,
          error: { kind: 'api', message: compact(`${pubmed.message}；${arxiv.message}`) }
        };
      }
      return {
        ok: true,
        latencyMs,
        results: [...pubmed.rows, ...arxiv.rows].slice(0, limit)
      };
    }
  }
};
