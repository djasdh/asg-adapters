const ADAPTER = 'scix-nasa-ads-00971cad';
const SEARCH_TOOL = 'search';
const PAGE_SIZE = 50;
const AUTH_HINT = /token|auth|401|403|unauthori[sz]ed|forbidden/i;
const BIBCODE_RE = /^[A-Za-z0-9][A-Za-z0-9._&+\-]{4,63}$/;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function invalidRef() {
  return fail('未知地址，应为 paper、citation 或 metric 引用', 'OBJECT_INVALID_REF');
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 500);
}

function isBibcode(value) {
  return typeof value === 'string' && BIBCODE_RE.test(value);
}

function contentText(response) {
  if (!Array.isArray(response?.content)) return '';
  return response.content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function payloadOf(response) {
  if (response?.structuredContent != null) return response.structuredContent;
  const text = contentText(response);
  if (!text.trim()) throw fail('上游响应为空', 'OBJECT_UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游响应不是有效 JSON', 'OBJECT_UPSTREAM_ERROR');
  }
}

function mapCallError(error) {
  const message = oneLine(error?.message ?? error) || '无法调用 SciX / NASA ADS MCP';
  const code = AUTH_HINT.test(message) ? 'OBJECT_AUTH_REQUIRED' : error?.code;
  return fail(message, code);
}

function mapToolError(response) {
  const message = oneLine(contentText(response)) || 'SciX / NASA ADS 上游工具返回错误';
  const code = AUTH_HINT.test(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR';
  return fail(message, code);
}

async function callSearch(args, signal, ctx) {
  let response;
  try {
    response = await ctx.mcp.call(SEARCH_TOOL, args, { signal });
  } catch (error) {
    throw mapCallError(error);
  }
  if (response?.isError) throw mapToolError(response);
  return payloadOf(response);
}

function totalOf(payload) {
  if (!payload || Array.isArray(payload) || typeof payload !== 'object') return null;
  const value = payload.total ?? payload.numFound ?? payload.total_results;
  const total = Number(value);
  return Number.isFinite(total) && total >= 0 ? total : null;
}

function listOf(payload) {
  const items = Array.isArray(payload)
    ? payload
    : payload?.papers ?? payload?.results ?? payload?.items;
  if (!Array.isArray(items)) {
    throw fail('上游搜索响应缺少文献列表', 'OBJECT_UPSTREAM_ERROR');
  }
  return { items, total: totalOf(payload) };
}

function normalizePaper(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  const bibcode = typeof item.bibcode === 'string' ? item.bibcode.trim() : '';
  if (!isBibcode(bibcode)) return null;
  return { ...item, bibcode };
}

function authorName(author) {
  if (typeof author === 'string') return author;
  return typeof author?.name === 'string' ? author.name : '';
}

function authorSummary(paper) {
  const raw = Array.isArray(paper.authors) ? paper.authors : [];
  const names = raw.map(authorName).filter(Boolean);
  if (!names.length) return '';
  const shown = names.slice(0, 3).join(', ');
  return names.length > 3 ? `${shown} et al.` : shown;
}

function yearLabel(year) {
  return year == null ? '' : String(year);
}

function citationLabel(count) {
  return count == null ? '' : `被引 ${count}`;
}

function resultText(paper) {
  const parts = [
    oneLine(paper.title),
    authorSummary(paper),
    yearLabel(paper.year),
    oneLine(paper.publication),
    citationLabel(paper.citation_count),
    `bibcode ${paper.bibcode}`
  ];
  return parts.filter(Boolean).join(' · ');
}

function paperRef(bibcode) {
  return `${ADAPTER}@paper=${bibcode}`;
}

function metricRef(bibcode) {
  return `${ADAPTER}@metric=${bibcode}`;
}

function citationRef(bibcode, offset = 0) {
  return offset > 0
    ? `${ADAPTER}@citation=${bibcode};offset=${offset}`
    : `${ADAPTER}@citation=${bibcode}`;
}

function toResult(item) {
  const paper = normalizePaper(item);
  if (!paper) return null;
  return { ref: paperRef(paper.bibcode), text: resultText(paper) };
}

function quoteQuery(value) {
  return `"${value.replace(/[\\"]/g, '\\$&')}"`;
}

async function runSearch(args, signal, ctx) {
  const payload = await callSearch(args, signal, ctx);
  return listOf(payload);
}

async function fetchPaper(bibcode, signal, ctx) {
  const query = `bibcode:${quoteQuery(bibcode)}`;
  const { items } = await runSearch({ query, rows: 1 }, signal, ctx);
  const paper = items
    .map(normalizePaper)
    .filter(Boolean)
    .find((item) => item.bibcode === bibcode);
  if (!paper) throw fail(`未找到文献 ${bibcode}`, 'OBJECT_NOT_FOUND');
  return paper;
}

function parseKind(address) {
  const value = typeof address === 'string' ? address : '';
  const match = /^(paper|citation|metric)=(.+)$/.exec(value);
  if (!match) throw invalidRef();
  return { type: match[1], rest: match[2] };
}

function parseCitationRest(rest) {
  const match = /^([^;]+)(?:;offset=(\d+))?$/.exec(rest);
  if (!match || !isBibcode(match[1])) throw invalidRef();
  const offset = match[2] === undefined ? 0 : Number(match[2]);
  if (!Number.isSafeInteger(offset) || offset < 0) throw invalidRef();
  return { bibcode: match[1], offset };
}

function splitRest(type, rest) {
  if (type === 'citation') return parseCitationRest(rest);
  if (!isBibcode(rest)) throw invalidRef();
  return { bibcode: rest, offset: 0 };
}

async function resolvePaper(bibcode, signal, ctx) {
  const paper = await fetchPaper(bibcode, signal, ctx);
  return {
    type: 'paper',
    data: paper,
    links: {
      metric: { ref: metricRef(bibcode), text: '引文指标' },
      citations: { ref: citationRef(bibcode), text: '被引文献' }
    }
  };
}

async function resolveMetric(bibcode, signal, ctx) {
  const paper = await fetchPaper(bibcode, signal, ctx);
  const count = typeof paper.citation_count === 'number' ? paper.citation_count : null;
  return {
    type: 'metric',
    data: { bibcode, citation_count: count },
    links: {
      paper: { ref: paperRef(bibcode), text: oneLine(paper.title) || bibcode }
    }
  };
}

function buildPageLinks(bibcode, offset, rawCount, total) {
  const links = {};
  if (offset > 0) {
    links.prev = {
      ref: citationRef(bibcode, Math.max(0, offset - PAGE_SIZE)),
      text: '上一页'
    };
  }
  const moreByCount = rawCount >= PAGE_SIZE;
  const moreByTotal = total != null && offset + rawCount < total;
  if (moreByCount && (total == null || moreByTotal)) {
    links.next = {
      ref: citationRef(bibcode, offset + PAGE_SIZE),
      text: '下一页'
    };
  }
  return links;
}

async function resolveCitations(bibcode, offset, signal, ctx) {
  await fetchPaper(bibcode, signal, ctx);
  const query = `citations(${bibcode})`;
  const { items, total } = await runSearch({ query, rows: PAGE_SIZE, offset }, signal, ctx);
  const refs = items.map(toResult).filter(Boolean);
  return {
    type: 'citation',
    data: { bibcode, offset, total, items: refs },
    links: buildPageLinks(bibcode, offset, items.length, total)
  };
}

export async function resolve(address, { signal } = {}, ctx) {
  const { type, rest } = parseKind(address);
  const { bibcode, offset } = splitRest(type, rest);
  if (type === 'paper') return resolvePaper(bibcode, signal, ctx);
  if (type === 'metric') return resolveMetric(bibcode, signal, ctx);
  return resolveCitations(bibcode, offset, signal, ctx);
}

function clampLimit(value) {
  const limit = Number(value);
  if (!Number.isFinite(limit) || limit <= 0) return 10;
  return Math.min(Math.floor(limit), PAGE_SIZE);
}

function searchFailure(error, started) {
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: {
      kind: 'api',
      message: oneLine(error?.message ?? error) || 'SciX / NASA ADS 搜索失败'
    }
  };
}

export const engine = {
  id: 'gateway.search:scix-nasa-ads-00971cad',
  group: 'gateway.search',
  name: 'scix_nasa_ads',
  displayName: 'SciX / NASA ADS 文献搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'first_author:"Perlmutter" supernova',
        'author:"Einstein" year:1905',
        'citations(1999ApJ...517..565P)'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options = {}, ctx) {
      const started = Date.now();
      const text = typeof query === 'string' ? oneLine(query) : '';
      if (!text) {
        return {
          ok: false,
          latencyMs: 0,
          error: { kind: 'api', message: '查询不能为空' }
        };
      }
      try {
        const limit = clampLimit(options?.recallLimit);
        const { items } = await runSearch(
          { query: text, rows: limit },
          options?.signal,
          ctx
        );
        const results = items.map(toResult).filter(Boolean).slice(0, limit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return searchFailure(error, started);
      }
    }
  }
};
