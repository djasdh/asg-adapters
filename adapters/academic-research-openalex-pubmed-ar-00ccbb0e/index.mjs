const ADAPTER = 'academic-research-openalex-pubmed-ar-00ccbb0e';

const SOURCE = {
  search: 'academic_research_search_all_sources',
  paper: 'academic_research_paper_details',
  citation: 'academic_research_citation_graph',
};

const DOI_ADDRESS = /^(paper|citation)=doi:(.+)$/;

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function isObject(value) {
  return value !== null && typeof value === 'object';
}

function isRecord(value) {
  return isObject(value) && !Array.isArray(value);
}

function normalizeDoi(value) {
  if (typeof value !== 'string') return '';
  let doi = value.trim();
  if (!doi) return '';
  doi = doi.replace(/^doi:\s*/i, '').replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '').trim();
  return /^10\.\d{4,9}\/\S+$/.test(doi) ? doi : '';
}

function parseAddress(address) {
  const match = DOI_ADDRESS.exec(String(address ?? ''));
  if (!match) {
    fail('OBJECT_INVALID_REF', '地址应为 paper=doi:<DOI> 或 citation=doi:<DOI>');
  }
  let raw = match[2];
  try {
    raw = decodeURIComponent(raw);
  } catch {
    fail('OBJECT_INVALID_REF', 'DOI 编码无效');
  }
  const doi = normalizeDoi(raw);
  if (!doi) fail('OBJECT_INVALID_REF', 'DOI 格式无效');
  return { type: match[1], doi };
}

function paperRef(doi) {
  return `${ADAPTER}@paper=doi:${encodeURIComponent(doi)}`;
}

function citationRef(doi) {
  return `${ADAPTER}@citation=doi:${encodeURIComponent(doi)}`;
}

function errorText(value) {
  if (typeof value === 'string') return value.trim();
  if (isRecord(value) && typeof value.message === 'string') return value.message.trim();
  if (value == null) return '';
  return JSON.stringify(value).slice(0, 500);
}

function classifyFailure(message) {
  const text = String(message || '').toLowerCase();
  if (/\bauth(?:entication|orization)?\b|token|unauthor|forbidden|401|403/.test(text)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/not found|no such|404|不存在/.test(text)) return 'OBJECT_NOT_FOUND';
  return 'UPSTREAM_ERROR';
}

function toolFailure(message) {
  const text = message || '上游工具调用失败';
  return Object.assign(new Error(text), { code: classifyFailure(text) });
}

function upstreamMessage(response) {
  const content = Array.isArray(response?.content) ? response.content : [];
  const parts = content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text.trim())
    .filter(Boolean);
  if (parts.length) return parts.join(' ').slice(0, 500);
  if (response?.structuredContent != null) {
    return JSON.stringify(response.structuredContent).slice(0, 500);
  }
  return '';
}

function hasRealData(payload) {
  return [
    'doi', 'DOI', 'title', 'papers', 'results', 'items', 'records', 'works',
    'citations', 'references',
  ].some((key) => payload[key] != null);
}

function rejectErrorPayload(payload) {
  if (!isRecord(payload) || payload.error == null) return payload;
  if (hasRealData(payload)) return payload;
  throw toolFailure(errorText(payload.error) || '上游返回错误');
}

function parseJsonText(text) {
  const source = String(text ?? '').trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(source);
  const body = fenced ? fenced[1].trim() : source;
  try {
    return JSON.parse(body);
  } catch {
    fail('UPSTREAM_BAD_RESPONSE', '上游文本不是有效 JSON');
  }
}

function textPayload(response) {
  const content = Array.isArray(response?.content) ? response.content : [];
  const part = content.find((item) => item && item.type === 'text' && typeof item.text === 'string');
  if (!part) fail('UPSTREAM_BAD_RESPONSE', '上游未返回可解析内容');
  return parseJsonText(part.text);
}

function readPayload(response) {
  const raw = response?.structuredContent != null
    ? response.structuredContent
    : textPayload(response);
  const payload = typeof raw === 'string' ? parseJsonText(raw) : raw;
  if (payload == null) fail('UPSTREAM_BAD_RESPONSE', '上游返回为空');
  return rejectErrorPayload(payload);
}

async function callTool(ctx, source, args, signal) {
  if (signal?.aborted) fail('OBJECT_CANCELLED', '操作已取消');
  let response;
  try {
    response = await ctx.mcp.call(source, args);
  } catch (error) {
    throw toolFailure(errorText(error?.message ?? error));
  }
  if (!response) fail('UPSTREAM_BAD_RESPONSE', '上游没有返回');
  if (response.isError) throw toolFailure(upstreamMessage(response));
  return readPayload(response);
}

function doiFromValues(values) {
  for (const value of values) {
    const doi = normalizeDoi(value);
    if (doi) return doi;
  }
  return '';
}

function rawDoiFrom(record) {
  const direct = doiFromValues([record.doi, record.DOI, record.doi_url, record.url]);
  if (direct) return direct;
  for (const key of ['ids', 'externalIds', 'identifiers', 'paper', 'metadata']) {
    const bag = record[key];
    if (!isRecord(bag)) continue;
    const nested = doiFromValues([bag.doi, bag.DOI, bag.doi_url, bag.url]);
    if (nested) return nested;
  }
  return '';
}

function collectPapers(value, depth = 0, out = []) {
  if (depth > 6 || !isObject(value)) return out;
  if (Array.isArray(value)) return collectArray(value, depth, out);
  if (rawDoiFrom(value)) out.push(value);
  for (const child of Object.values(value)) collectPapers(child, depth + 1, out);
  return out;
}

function collectArray(items, depth, out) {
  for (const item of items) collectPapers(item, depth + 1, out);
  return out;
}

function cleanText(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

function titleOf(record) {
  const values = [
    record.title, record.display_name, record.displayName, record.name,
    record.paper?.title, record.metadata?.title,
  ];
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return cleanText(value);
  }
  return '';
}

function firstText(values) {
  for (const value of values) {
    const usable = typeof value === 'string' || typeof value === 'number';
    if (usable && String(value).trim()) return cleanText(String(value));
  }
  return '';
}

function candidateText(record, doi) {
  const year = firstText([record.publication_year, record.year, record.published, record.published_date]);
  const venue = firstText([
    record.venue, record.journal, record.host_venue?.display_name,
    record.primary_location?.source?.display_name,
  ]);
  const title = titleOf(record) || '（上游未提供标题）';
  return cleanText([title, year, venue, `DOI: ${doi}`].filter(Boolean).join(' | ')).slice(0, 1000);
}

function toCandidate(record) {
  const doi = rawDoiFrom(record);
  if (!doi) return null;
  return { ref: paperRef(doi), text: candidateText(record, doi) };
}

function candidatesFrom(payload, limit) {
  const out = [];
  const seen = new Set();
  for (const record of collectPapers(payload)) {
    const candidate = toCandidate(record);
    if (!candidate || seen.has(candidate.ref)) continue;
    seen.add(candidate.ref);
    out.push(candidate);
    if (out.length >= limit) break;
  }
  return out;
}

function recallLimit(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 10;
  return Math.min(100, Math.floor(n));
}

async function runSearch(ctx, query, options) {
  const text = String(query ?? '').trim();
  if (!text) throw new Error('查询不能为空');
  const payload = await callTool(ctx, SOURCE.search, { query: text }, options?.signal);
  return candidatesFrom(payload, recallLimit(options?.recallLimit));
}

async function resolvePaper(doi, signal, ctx) {
  const data = await callTool(ctx, SOURCE.paper, { doi }, signal);
  if (!isRecord(data)) fail('UPSTREAM_BAD_RESPONSE', '论文详情不是对象');
  return {
    type: 'paper',
    data,
    links: {
      citation_graph: { ref: citationRef(doi), text: '该论文的引用图谱' },
    },
  };
}

async function resolveCitation(doi, signal, ctx) {
  const data = await callTool(ctx, SOURCE.citation, { doi }, signal);
  if (!isRecord(data)) fail('UPSTREAM_BAD_RESPONSE', '引用图谱不是对象');
  return {
    type: 'citation',
    data,
    links: {
      paper: { ref: paperRef(doi), text: '图谱根论文' },
    },
  };
}

export async function resolve(address, { signal } = {}, ctx) {
  const target = parseAddress(address);
  if (target.type === 'paper') return resolvePaper(target.doi, signal, ctx);
  return resolveCitation(target.doi, signal, ctx);
}

export const engine = {
  id: `gateway.search:${ADAPTER}`,
  group: 'gateway.search',
  name: ADAPTER,
  displayName: 'Academic Research 论文搜索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['deep learning LeCun Nature 2015', 'CRISPR cancer immunotherapy review'],
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const results = await runSearch(ctx, query, options);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: 'api',
            message: errorText(error?.message ?? error) || '搜索失败',
          },
        };
      }
    },
  },
};
