const ADAPTER = 'strata-academic-paper-search-f79e4041';
const TOOL = 'search_academic_papers';
const REF_RE = /^paper=(.+)$/;
const DOI_RE = /^10\.\d{4,9}\/\S+$/i;
const OPENALEX_RE = /^W\d+$/i;
const ITEM_KEYS = ['results', 'papers', 'works', 'items', 'data', 'hits', 'result'];

function fail(message, code) {
  throw Object.assign(new Error(message), { code });
}

function normalizeDoi(value) {
  if (typeof value !== 'string') return null;
  const text = value
    .trim()
    .replace(/^doi:\s*/i, '')
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '');
  return DOI_RE.test(text) ? text : null;
}

function normalizeOpenAlex(value) {
  if (typeof value !== 'string') return null;
  const match = /(?:^|\/)(W\d+)$/i.exec(value.trim());
  return match ? match[1].toUpperCase() : null;
}

function normalizeId(value) {
  return normalizeDoi(value) ?? normalizeOpenAlex(value);
}

function extractId(paper) {
  if (!paper || typeof paper !== 'object') return null;
  const candidates = [
    paper.doi,
    paper.DOI,
    paper.doi_url,
    paper.url,
    paper.id,
    paper.openalex_id,
    paper.openalex,
    paper.work_id
  ];
  for (const candidate of candidates) {
    const id = normalizeId(candidate);
    if (id) return id;
  }
  return null;
}

function matchesId(paper, id) {
  if (!paper || typeof paper !== 'object') return false;
  if (DOI_RE.test(id)) {
    const doi = normalizeDoi(
      firstDefined(paper.doi, paper.DOI, paper.doi_url, paper.id, paper.url)
    );
    return sameId(doi, id);
  }
  const openalex = normalizeOpenAlex(
    firstDefined(paper.openalex_id, paper.openalex, paper.id, paper.work_id, paper.url)
  );
  return sameId(openalex, id);
}

function firstDefined(...values) {
  return values.find((value) => value !== undefined && value !== null && value !== '');
}

function decodeInvertedIndex(index) {
  if (!index || typeof index !== 'object') return null;
  const words = [];
  for (const [word, positions] of Object.entries(index)) {
    if (!Array.isArray(positions)) continue;
    for (const position of positions) {
      if (Number.isInteger(position) && position >= 0) words[position] = word;
    }
  }
  return words.length ? words.join(' ') : null;
}

function authorNames(authors) {
  if (typeof authors === 'string') {
    return authors.split(/[;,]/).map((name) => name.trim()).filter(Boolean);
  }
  if (!Array.isArray(authors)) return [];
  return authors
    .map((author) => {
      if (typeof author === 'string') return author.trim();
      if (!author || typeof author !== 'object') return '';
      const nested =
        author.author && typeof author.author === 'object'
          ? author.author.display_name
          : null;
      const value =
        author.name ||
        author.display_name ||
        nested ||
        [author.given, author.family].filter(Boolean).join(' ');
      return String(value ?? '').trim();
    })
    .filter(Boolean);
}

function normalizePaper(paper, fallbackId) {
  const source = paper && typeof paper === 'object' ? paper : {};
  const doi =
    normalizeDoi(firstDefined(source.doi, source.DOI, source.doi_url)) ??
    (DOI_RE.test(fallbackId) ? fallbackId : null);
  const openalex =
    normalizeOpenAlex(firstDefined(source.openalex_id, source.openalex, source.id, source.work_id)) ??
    (OPENALEX_RE.test(fallbackId) ? fallbackId : null);
  const title = String(firstDefined(source.title, source.display_name, source.name) ?? '').trim() || null;
  const yearNumber = Number(firstDefined(source.year, source.publication_year, source.published_year));
  const year = Number.isFinite(yearNumber) && yearNumber > 0 ? yearNumber : null;
  const venueRaw = firstDefined(
    source.venue,
    source.journal,
    source.host_venue?.display_name,
    source.primary_location?.source?.display_name,
    source.source?.display_name
  );
  const venue = typeof venueRaw === 'string' ? venueRaw.trim() || null : venueRaw?.display_name ?? null;
  const citationsNumber = Number(firstDefined(source.citations, source.cited_by_count, source.citation_count));
  const citations = Number.isFinite(citationsNumber) ? citationsNumber : null;
  const abstract =
    String(
      firstDefined(source.abstract, source.abstract_text) ??
        decodeInvertedIndex(source.abstract_inverted_index) ??
        ''
    ).trim() || null;
  const url =
    String(
      firstDefined(source.url, source.landing_page_url, source.doi_url) ??
        (doi
          ? `https://doi.org/${doi}`
          : openalex
            ? `https://openalex.org/${openalex}`
            : '')
    ).trim() || null;
  return {
    id: doi ?? openalex ?? fallbackId,
    title,
    authors: authorNames(firstDefined(source.authors, source.author, source.authorships)),
    year,
    venue,
    citations,
    doi,
    openalex_id: openalex,
    abstract,
    url
  };
}

function errorText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return (
    content
      .map((part) => (typeof part?.text === 'string' ? part.text : ''))
      .filter(Boolean)
      .join(' ')
      .trim() || '上游返回错误'
  );
}

function upstreamError(message) {
  const text = String(message || '上游调用失败').trim();
  if (/401|403|unauthori[sz]ed|forbidden|authentication|api[ _-]?key/i.test(text)) {
    return Object.assign(new Error(`上游需要授权：${text}`), { code: 'OBJECT_AUTH_REQUIRED' });
  }
  if (/402|429|quota|rate limit|too many requests|payment/i.test(text)) {
    return Object.assign(new Error(`上游限流或需要付费：${text}`), {
      code: 'OBJECT_RATE_LIMITED'
    });
  }
  return Object.assign(new Error(`上游调用失败：${text}`), { code: 'OBJECT_UNAVAILABLE' });
}

async function callTool(query, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(TOOL, { query });
  } catch (error) {
    throw upstreamError(error?.message ?? String(error));
  }
  if (result?.isError) throw upstreamError(errorText(result));
  return result;
}

function decodePayload(result) {
  if (result?.structuredContent !== undefined && result?.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = (Array.isArray(result?.content) ? result.content : [])
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join('\n')
    .trim();
  if (!text) fail('上游未返回内容', 'OBJECT_UNAVAILABLE');
  try {
    return JSON.parse(text);
  } catch {
    fail('上游返回了无法解析的内容', 'OBJECT_UNAVAILABLE');
  }
}

function findItems(value, depth = 0) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object' || depth > 2) return [];
  for (const key of ITEM_KEYS) {
    if (key in value) {
      const found = findItems(value[key], depth + 1);
      if (found.length) return found;
    }
  }
  return value.title || value.doi || value.DOI || value.openalex_id ? [value] : [];
}

async function fetchItems(query, ctx) {
  const result = await callTool(query, ctx);
  return findItems(decodePayload(result));
}

function encodeId(id) {
  return encodeURIComponent(id).replace(/%2F/gi, '/');
}

function parseAddress(address) {
  const match = REF_RE.exec(String(address ?? ''));
  if (!match) fail('未知的论文地址', 'OBJECT_INVALID_REF');
  let raw;
  try {
    raw = decodeURIComponent(match[1]);
  } catch {
    fail('论文地址编码无效', 'OBJECT_INVALID_REF');
  }
  const id = normalizeId(raw);
  if (!id) fail('论文地址必须是 DOI 或 OpenAlex Work ID', 'OBJECT_INVALID_REF');
  return id;
}

function sameId(left, right) {
  return Boolean(left && right && left.toLowerCase() === right.toLowerCase());
}

export async function resolve(address, options, ctx) {
  const signal = options?.signal;
  if (signal?.aborted) fail('请求已取消', 'OBJECT_UNAVAILABLE');
  const id = parseAddress(address);
  const items = await fetchItems(id, ctx);
  if (signal?.aborted) fail('请求已取消', 'OBJECT_UNAVAILABLE');
  const paper = items.find((item) => matchesId(item, id));
  if (!paper) fail('未找到对应论文', 'OBJECT_NOT_FOUND');
  return { type: 'paper', data: normalizePaper(paper, id) };
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function resultText(paper) {
  const parts = [];
  if (paper.title) parts.push(paper.title);
  if (paper.authors.length) {
    parts.push(
      `${paper.authors.slice(0, 3).join(', ')}${paper.authors.length > 3 ? ' 等' : ''}`
    );
  }
  if (paper.year) parts.push(String(paper.year));
  if (paper.venue) parts.push(paper.venue);
  if (paper.doi) parts.push(`DOI ${paper.doi}`);
  if (paper.citations !== null) parts.push(`被引 ${paper.citations}`);
  if (paper.abstract) parts.push(paper.abstract.slice(0, 300));
  return oneLine(parts.join(' · ')) || `论文 ${paper.id}`;
}

export const engine = {
  id: `gateway.search:${ADAPTER}`,
  group: 'gateway.search',
  name: ADAPTER,
  displayName: 'Strata 学术论文',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['10.1038/nature14539', 'attention is all you need', 'graph neural networks']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      try {
        const text = String(query ?? '').trim();
        if (!text) {
          return {
            ok: false,
            latencyMs: Date.now() - startedAt,
            error: { kind: 'api', message: '查询不能为空' }
          };
        }
        if (options?.signal?.aborted) {
          return {
            ok: false,
            latencyMs: Date.now() - startedAt,
            error: { kind: 'api', message: '请求已取消' }
          };
        }
        const items = await fetchItems(text, ctx);
        const results = [];
        for (const item of items) {
          const id = extractId(item);
          if (!id) continue;
          const paper = normalizePaper(item, id);
          results.push({
            ref: `${ADAPTER}@paper=${encodeId(paper.id)}`,
            text: resultText(paper)
          });
        }
        const recall = Number(options?.recallLimit);
        const limited = Number.isFinite(recall) && recall > 0 ? results.slice(0, recall) : results;
        return { ok: true, latencyMs: Date.now() - startedAt, results: limited };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: { kind: 'api', message: String(error?.message ?? error) }
        };
      }
    }
  }
};
