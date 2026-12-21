const PREFIX = 'arxiv-blazickjp';
const SEARCH_TOOL = 'arxiv_blazickjp_search_papers';
const ID_RE = /^(?:\d{4}\.\d{4,5}|[a-z][a-z-]*(?:\.[A-Z]{2})?\/\d{7})(?:v\d+)?$/i;

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function asText(value) {
  if (value == null) return '';
  return String(value).replace(/\s+/g, ' ').trim();
}

function cleanId(value) {
  let id = asText(value);
  id = id.replace(/^https?:\/\/arxiv\.org\/(?:abs|pdf)\//i, '');
  id = id.replace(/\.pdf$/i, '');
  id = id.replace(/^arxiv:/i, '');
  id = id.replace(/v\d+$/i, '');
  return ID_RE.test(id) ? id : '';
}

function rawId(paper) {
  if (typeof paper === 'string') return paper;
  if (!paper || typeof paper !== 'object') return '';
  if (typeof paper.id === 'string') return paper.id;
  if (typeof paper.arxiv_id === 'string') return paper.arxiv_id;
  if (typeof paper.paper_id === 'string') return paper.paper_id;
  return '';
}

function authorName(author) {
  if (typeof author === 'string') return asText(author);
  if (author && typeof author === 'object' && typeof author.name === 'string') {
    return asText(author.name);
  }
  return '';
}

function authorsOf(raw) {
  if (Array.isArray(raw.authors)) return raw.authors.map(authorName).filter(Boolean);
  if (typeof raw.authors === 'string') {
    return raw.authors.split(',').map(authorName).filter(Boolean);
  }
  return [];
}

function stringList(value) {
  if (!Array.isArray(value)) return [];
  return value.map(asText).filter(Boolean);
}

function normalizePaper(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = cleanId(rawId(raw));
  if (!id) return null;
  const title = asText(raw.title);
  if (!title) return null;
  const abstract = asText(raw.abstract) || asText(raw.summary);
  return {
    id,
    title,
    authors: authorsOf(raw),
    abstract,
    published: asText(raw.published),
    updated: asText(raw.updated),
    categories: stringList(raw.categories),
    pdf_url: asText(raw.pdf_url) || `https://arxiv.org/pdf/${id}`,
    abs_url: asText(raw.abs_url) || `https://arxiv.org/abs/${id}`
  };
}

function parseMaybeJson(value) {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function unwrap(data) {
  const value = parseMaybeJson(data);
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  if (typeof value.result !== 'string') return value;
  return parseMaybeJson(value.result);
}

function toolError(result) {
  if (!result) return '上游检索失败';
  if (!result.isError) return '';
  const content = Array.isArray(result.content) ? result.content : [];
  const first = content[0];
  if (!first) return '上游检索失败';
  if (typeof first.text !== 'string') return '上游检索失败';
  const detail = first.text.trim();
  if (!detail) return '上游检索失败';
  return `上游检索失败：${detail.slice(0, 200)}`;
}

function parsePayload(result) {
  const error = toolError(result);
  if (error) throw new Error(error);
  if (result.structuredContent != null) return unwrap(result.structuredContent);
  const content = Array.isArray(result.content) ? result.content : [];
  const text = content[0] && typeof content[0].text === 'string' ? content[0].text : '';
  const data = parseMaybeJson(text);
  if (!data || typeof data !== 'object') throw new Error('上游返回格式无法解析');
  return unwrap(data);
}

function papersOf(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return [];
  if (Array.isArray(data.papers)) return data.papers;
  if (Array.isArray(data.results)) return data.results;
  return [];
}

async function fetchPapers(query, maxResults, ctx) {
  const result = await ctx.mcp.call(SEARCH_TOOL, {
    query,
    max_results: maxResults
  });
  const list = papersOf(parsePayload(result));
  const papers = [];
  for (const raw of list) {
    const paper = normalizePaper(raw);
    if (paper) papers.push(paper);
  }
  return papers;
}

export async function resolve(address, { signal, version }, ctx) {
  const match = /^paper=(.+)$/.exec(address);
  if (!match) throw fail('未知地址', 'OBJECT_INVALID_REF');
  const id = cleanId(match[1]);
  if (!id) throw fail('无效的 arXiv 论文标识', 'OBJECT_INVALID_REF');
  const papers = await fetchPapers(id, 20, ctx);
  const paper = papers.find((item) => item.id === id);
  if (!paper) throw fail('未找到对应论文', 'OBJECT_NOT_FOUND');
  return { type: 'paper', data: paper };
}

function limitOf(options) {
  const requested = Number(options && options.recallLimit);
  if (Number.isFinite(requested) && requested > 0) {
    return Math.min(Math.floor(requested), 10);
  }
  return 5;
}

function toSearchResult(paper) {
  const summary = paper.abstract.slice(0, 240);
  const text = summary ? `${paper.title} — ${summary}` : paper.title;
  return {
    ref: `${PREFIX}@paper=${paper.id}`,
    text: asText(text)
  };
}

function messageOf(error) {
  if (error && typeof error.message === 'string' && error.message.trim()) {
    return error.message;
  }
  return '检索失败';
}

export const engine = {
  id: 'gateway.search:arxiv-blazickjp',
  group: 'gateway.search',
  name: 'arxiv-blazickjp',
  displayName: 'arXiv 论文搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'attention is all you need',
        'graph neural networks for molecules',
        'large language model reasoning'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const cleaned = asText(query);
        if (!cleaned) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'api', message: '查询不能为空' }
          };
        }
        const papers = await fetchPapers(cleaned, limitOf(options), ctx);
        const results = papers.map(toSearchResult);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: messageOf(error) }
        };
      }
    }
  }
};
