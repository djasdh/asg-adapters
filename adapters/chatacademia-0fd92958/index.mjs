const ADAPTER = 'chatacademia-0fd92958';
const SEARCH_TOOL = 'chatacademia_search_papers';
const VERIFY_TOOL = 'chatacademia_verify_citations';
const AUTH_RE = /oauth|unauthor|authenticat|sign[ -]?in|log[ -]?in|token (?:expired|invalid)|401/i;
const NOT_FOUND_RE = /not found|no (?:matching )?(?:paper|citation)|unable to (?:find|locate)/i;
const REF_RE = /^(paper|citation)=([^\s#]+)$/;

function fail(message, code) {
  throw Object.assign(new Error(message), code ? { code } : {});
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function textOf(res) {
  if (!Array.isArray(res?.content)) return '';
  return res.content
    .filter((part) => part && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function payloadOf(res) {
  if (res?.isError) {
    const message = oneLine(textOf(res));
    if (AUTH_RE.test(message)) fail('需要登录 ChatAcademia 或授权已失效', 'OBJECT_AUTH_REQUIRED');
    if (NOT_FOUND_RE.test(message)) fail('ChatAcademia 未找到对应记录', 'OBJECT_NOT_FOUND');
    fail(`ChatAcademia 调用失败：${message.slice(0, 200) || '上游返回错误'}`);
  }
  if (res?.structuredContent != null) return res.structuredContent;
  const text = textOf(res);
  if (!text) fail('ChatAcademia 返回空响应');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function invoke(ctx, tool, args) {
  try {
    return payloadOf(await ctx.mcp.call(tool, args));
  } catch (err) {
    if (typeof err?.code === 'string' && err.code.startsWith('OBJECT_')) throw err;
    if (AUTH_RE.test(String(err?.message ?? ''))) {
      fail('需要登录 ChatAcademia 或授权已失效', 'OBJECT_AUTH_REQUIRED');
    }
    throw err;
  }
}

function cleanDoi(value) {
  if (typeof value !== 'string') return null;
  const doi = value.trim()
    .replace(/^<|>$/g, '')
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
    .replace(/^doi:\s*/i, '');
  return /^10\.\d{4,9}\/\S+$/.test(doi) ? doi : null;
}

function arxivKey(value) {
  if (typeof value !== 'string') return null;
  const id = value.trim()
    .replace(/^https?:\/\/arxiv\.org\/(?:abs|pdf)\//i, '')
    .replace(/^arxiv:\s*/i, '')
    .replace(/\.pdf$/i, '');
  const ok = /^(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?\/\d{7})(?:v\d+)?$/i.test(id);
  return ok ? `arXiv:${id}` : null;
}

function paperKey(paper) {
  if (!paper || typeof paper !== 'object') return null;
  const identifier = typeof paper.identifier === 'string' ? paper.identifier : null;
  const doi = cleanDoi(
    paper.doi ?? paper.DOI ?? paper.identifier?.doi ?? identifier ?? paper.id
  );
  if (doi) return doi;
  return arxivKey(
    paper.arxiv ?? paper.arxivId ?? paper.arxiv_id ?? paper.identifier?.arxiv ?? identifier
  );
}

function citationKey(item) {
  if (typeof item === 'string') return cleanDoi(item);
  if (!item || typeof item !== 'object') return null;
  const nested = typeof item.citation === 'string' ? item.citation : item.citation?.doi;
  const raw = item.doi ?? item.DOI ?? item.identifier?.doi ?? nested ?? item.identifier;
  return cleanDoi(typeof raw === 'string' ? raw : raw?.doi);
}

function sameKey(a, b) {
  return typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
}

function recordsOf(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return [];
  for (const key of ['results', 'papers', 'items', 'citations']) {
    if (Array.isArray(data[key])) return data[key];
  }
  if (data.data != null) return recordsOf(data.data);
  return [data];
}

function authorsOf(paper) {
  const authors = paper.authors ?? paper.author ?? paper.creators;
  if (typeof authors === 'string') return authors;
  if (!Array.isArray(authors)) return '';
  return authors
    .map((author) => {
      if (typeof author === 'string') return author;
      return author?.name ?? [author?.given, author?.family].filter(Boolean).join(' ');
    })
    .filter(Boolean)
    .join(', ');
}

function toSearchResult(paper) {
  if (!paper || typeof paper !== 'object') return null;
  const key = paperKey(paper);
  if (!key) return null;
  const title = oneLine(paper.title ?? paper.name ?? key);
  const authors = oneLine(authorsOf(paper));
  const year = oneLine(
    paper.year ?? paper.publicationYear ?? paper.issued?.['date-parts']?.[0]?.[0] ??
    String(paper.published ?? '').slice(0, 4)
  );
  const venue = oneLine(paper.venue ?? paper.journal ?? paper.containerTitle ?? paper.publisher ?? '');
  const abstract = oneLine(paper.abstract ?? paper.summary ?? '');
  const meta = [authors, year ? `(${year})` : '', venue].filter(Boolean).join(' ');
  const text = oneLine(`${title}${meta ? ` — ${meta}` : ''}${abstract ? `. ${abstract}` : ''}`).slice(0, 600);
  return { ref: `${ADAPTER}@paper=${key}`, text };
}

function paperData(item, key) {
  if (!item || typeof item !== 'object') fail('ChatAcademia 文献记录格式异常');
  const data = { ...item, identifier: key };
  if (key.startsWith('10.') && !data.doi) data.doi = key;
  return data;
}

function citationData(item, doi) {
  if (item && typeof item === 'object') return { ...item, identifier: doi };
  return { identifier: doi, citation: doi, verification: item };
}

async function resolvePaper(key, ctx) {
  const data = await invoke(ctx, SEARCH_TOOL, { query: key, limit: 5 });
  const item = recordsOf(data).find((record) => sameKey(paperKey(record), key));
  if (!item) fail(`未找到论文 ${key}`, 'OBJECT_NOT_FOUND');
  const result = { type: 'paper', data: paperData(item, key) };
  if (key.startsWith('10.')) {
    result.links = {
      citation: {
        ref: `${ADAPTER}@citation=${key}`,
        text: '核验该文献的引用信息'
      }
    };
  }
  return result;
}

async function resolveCitation(key, ctx) {
  const doi = cleanDoi(key);
  if (!doi) fail('citation 地址仅支持 DOI', 'OBJECT_INVALID_REF');
  const data = await invoke(ctx, VERIFY_TOOL, { citations: [doi] });
  const list = recordsOf(data);
  const item = list.find((record) => sameKey(citationKey(record), doi)) ?? list[0];
  if (item == null) fail(`未找到引用 ${doi}`, 'OBJECT_NOT_FOUND');
  return { type: 'citation', data: citationData(item, doi) };
}

export async function resolve(address, options, ctx) {
  const match = REF_RE.exec(String(address ?? ''));
  if (!match) fail('未知地址', 'OBJECT_INVALID_REF');
  const [, type, key] = match;
  return type === 'paper' ? resolvePaper(key, ctx) : resolveCitation(key, ctx);
}

export const engine = {
  id: 'gateway.search:chatacademia-0fd92958',
  group: 'gateway.search',
  name: 'chatacademia',
  displayName: 'ChatAcademia 论文检索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: [
      'transformer attention mechanism',
      'CRISPR off-target detection',
      'graph neural networks for drug discovery'
    ]
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const q = oneLine(query);
      if (!q) return { ok: true, latencyMs: Date.now() - started, results: [] };
      const requested = Number(options?.recallLimit);
      const limit = Math.min(Math.max(Number.isFinite(requested) ? requested : 10, 1), 20);
      try {
        const data = await invoke(ctx, SEARCH_TOOL, { query: q, limit });
        const results = recordsOf(data)
          .map(toSearchResult)
          .filter(Boolean)
          .slice(0, limit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: 'api',
            message: oneLine(err?.message || 'ChatAcademia 搜索失败').slice(0, 300)
          }
        };
      }
    }
  }
};
