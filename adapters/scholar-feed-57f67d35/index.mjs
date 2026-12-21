const ADAPTER = 'scholar-feed-57f67d35';
const SOURCE_SEARCH = 'scholar_feed_search_papers';
const SOURCE_PAPER = 'scholar_feed_get_paper';
const SOURCE_CITATIONS = 'scholar_feed_get_citations';

const ARXIV_RE = /^(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(?:v\d+)?$/i;
const PAPER_FIELDS = 'arxiv_id,title,authors,year,categories,citation_count,venue_name,has_code,github_url,github_stars,llm_summary,abstract,llm_significance,primary_category,published_date,arxiv_url,pdf_url,impact_pct,institution_tags';

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function notFound(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_NOT_FOUND' });
}

function oneLine(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function textOf(result) {
  const content = result && Array.isArray(result.content) ? result.content : [];
  return content
    .map((part) => (part && typeof part.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join('\n');
}

function stripUntrusted(text) {
  const beginMark = '===== BEGIN UNTRUSTED PAPER CONTENT';
  const endMark = '===== END UNTRUSTED PAPER CONTENT';
  const begin = text.indexOf(beginMark);
  if (begin < 0) return text.trim();
  const newline = text.indexOf('\n', begin);
  const end = text.indexOf(endMark, newline);
  if (newline < 0 || end < 0) return text.trim();
  return text.slice(newline + 1, end).trim();
}

function parseResult(result, source) {
  if (result && result.isError) {
    const detail = oneLine(textOf(result)) || '未知错误';
    throw new Error(`上游 ${source} 调用失败: ${detail}`);
  }
  if (result && result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const raw = stripUntrusted(textOf(result));
  if (!raw) throw new Error(`上游 ${source} 返回为空`);
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error(`上游 ${source} 返回无法解析`);
  }
}

async function call(ctx, source, args, signal) {
  const options = signal ? { signal } : undefined;
  const result = await ctx.mcp.call(source, args, options);
  return parseResult(result, source);
}

function papersOf(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && Array.isArray(payload.papers)) return payload.papers;
  return [];
}

function paperIdOf(paper) {
  if (!paper || typeof paper !== 'object') return '';
  return typeof paper.arxiv_id === 'string' ? paper.arxiv_id.trim() : '';
}

function refOfPaper(id) {
  return `${ADAPTER}@paper=${id}`;
}

function paperText(paper) {
  const id = paperIdOf(paper);
  const title = oneLine(paper.title) || '(无标题)';
  const meta = [
    id ? `arXiv:${id}` : '',
    typeof paper.year === 'number' ? String(paper.year) : '',
    typeof paper.citation_count === 'number' ? `引用 ${paper.citation_count}` : '',
  ].filter(Boolean).join(' | ');
  const summary = oneLine(paper.llm_summary) || oneLine(paper.abstract);
  return [title, meta, summary.slice(0, 300)].filter(Boolean).join(' | ').replace(/\s+/g, ' ').trim();
}

function toPaperItems(papers) {
  const items = [];
  for (const paper of papers) {
    const id = paperIdOf(paper);
    if (!id || !ARXIV_RE.test(id)) continue;
    items.push({ ref: refOfPaper(id), text: paperText(paper) });
  }
  return items;
}

function citationLinks(arxivId) {
  return {
    cited_by: {
      ref: `${ADAPTER}@citation=${arxivId}:cited_by`,
      text: '被引论文列表',
    },
    citing: {
      ref: `${ADAPTER}@citation=${arxivId}:citing`,
      text: '参考文献列表',
    },
  };
}

async function resolvePaper(rawId, signal, ctx) {
  const id = rawId.trim();
  if (!ARXIV_RE.test(id)) throw invalidRef(`无效的 arXiv ID: ${rawId}`);
  const payload = await call(ctx, SOURCE_PAPER, { arxiv_ids: [id], fields: PAPER_FIELDS }, signal);
  const bare = id.replace(/v\d+$/i, '');
  const paper = papersOf(payload).find(
    (item) => paperIdOf(item).replace(/v\d+$/i, '') === bare,
  );
  if (!paper) throw notFound(`未找到论文 ${id}`);
  const canonicalId = paperIdOf(paper) || id;
  return {
    type: 'paper',
    data: paper,
    links: citationLinks(canonicalId),
  };
}

async function resolveCitation(raw, signal, ctx) {
  const match = /^([^:]+):(citing|cited_by)$/.exec(raw.trim());
  if (!match) throw invalidRef('引用地址应为 citation=<arxiv_id>:citing 或 citation=<arxiv_id>:cited_by');
  const id = match[1];
  if (!ARXIV_RE.test(id)) throw invalidRef(`无效的 arXiv ID: ${id}`);
  const direction = match[2];
  const payload = await call(
    ctx,
    SOURCE_CITATIONS,
    { arxiv_id: id, direction, limit: 50 },
    signal,
  );
  const items = toPaperItems(papersOf(payload));
  const data = {
    arxiv_id: id,
    direction,
    total: typeof payload?.total === 'number' ? payload.total : null,
    items,
  };
  return {
    type: 'collection',
    data,
    links: {
      anchor: { ref: refOfPaper(id), text: `论文 ${id}` },
    },
  };
}

function parseFeedPage(raw) {
  if (!raw) return 1;
  const page = Number(raw);
  if (!Number.isInteger(page) || page < 1 || page > 11) {
    throw invalidRef('动态流页码需为 1 到 11 的整数');
  }
  return page;
}

function feedLinks(sort, page, count) {
  const links = {};
  if (page > 1) {
    links.prev = {
      ref: `${ADAPTER}@feed=${sort}:${page - 1}`,
      text: '上一页',
    };
  }
  if (page < 11 && count === 20) {
    links.next = {
      ref: `${ADAPTER}@feed=${sort}:${page + 1}`,
      text: '下一页',
    };
  }
  return links;
}

async function resolveFeed(raw, signal, ctx) {
  const match = /^(trending|recent|impactful)(?::(\d+))?$/.exec(raw.trim());
  if (!match) throw invalidRef('动态流地址应为 feed=trending|recent|impactful[:页码]');
  const sort = match[1];
  const page = parseFeedPage(match[2]);
  const payload = await call(
    ctx,
    SOURCE_SEARCH,
    { sort, page, limit: 20 },
    signal,
  );
  const items = toPaperItems(papersOf(payload));
  const data = {
    sort,
    page,
    total: typeof payload?.total === 'number' ? payload.total : null,
    items,
  };
  return {
    type: 'collection',
    data,
    links: feedLinks(sort, page, items.length),
  };
}

export async function resolve(address, { signal } = {}, ctx) {
  if (typeof address !== 'string') throw invalidRef('地址必须是字符串');
  if (address.startsWith('paper=')) return resolvePaper(address.slice(6), signal, ctx);
  if (address.startsWith('citation=')) return resolveCitation(address.slice(9), signal, ctx);
  if (address.startsWith('feed=')) return resolveFeed(address.slice(5), signal, ctx);
  throw invalidRef('未知对象地址');
}

function clampLimit(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1) return 10;
  return Math.min(Math.floor(n), 50);
}

function errorMessage(error) {
  if (error instanceof Error) return oneLine(error.message) || '搜索失败';
  return oneLine(String(error)) || '搜索失败';
}

export const engine = {
  id: 'gateway.search:scholar-feed-57f67d35',
  group: 'gateway.search',
  name: 'scholar-feed-57f67d35',
  displayName: 'Scholar Feed',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'efficient attention mechanisms for long-context LLMs',
        'KV cache eviction',
      ],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options = {}, ctx) {
      const started = Date.now();
      try {
        const q = typeof query === 'string' ? query.trim() : '';
        if (!q) throw new Error('搜索查询不能为空');
        const limit = clampLimit(options.recallLimit);
        const payload = await call(
          ctx,
          SOURCE_SEARCH,
          { q, mode: 'semantic', limit, page: 1 },
          options.signal,
        );
        const results = toPaperItems(papersOf(payload));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: errorMessage(error) },
        };
      }
    },
  },
};
