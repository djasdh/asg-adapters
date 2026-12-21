const PREFIX = 'scopus-93da90a1';

const TOOLS = {
  search: 'scopus_93da90a1_scopus_search',
  authorSearch: 'scopus_93da90a1_author_search',
  affiliationSearch: 'scopus_93da90a1_affiliation_search',
  citation: 'scopus_93da90a1_citation_overview',
  plumx: 'scopus_93da90a1_plumx_metrics',
};

const EID_RE = /^2-s2\.0-\d+$/;
const AUTHOR_RE = /^\d+$/;
const AFFILIATION_RE = /^\d+$/;
const DOI_RE = /^10\.\d{4,9}\/\S+$/;

const MATCHERS = [
  [/^publication=(2-s2\.0-\d+)$/, 'publication'],
  [/^profile=author:(\d+)$/, 'author'],
  [/^profile=affiliation:(\d+)$/, 'affiliation'],
  [/^citation=(2-s2\.0-\d+)$/, 'citation'],
  [/^metric=doi:(10\.\d{4,9}\/\S+)$/, 'metric'],
];

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function asList(value) {
  if (Array.isArray(value)) return value;
  return value == null ? [] : [value];
}

function clean(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function textBlock(res) {
  return asList(res?.content).find((item) => item?.type === 'text');
}

function errorInfo(res) {
  const text = textBlock(res)?.text ?? '';
  try {
    const info = JSON.parse(text);
    return {
      code: info?.code,
      status: Number(info?.status),
      message: clean(info?.message),
    };
  } catch {
    return { message: clean(text) || '上游调用失败' };
  }
}

function payload(res) {
  if (res?.structuredContent != null) return res.structuredContent;
  try {
    return JSON.parse(textBlock(res)?.text ?? '');
  } catch {
    fail('OBJECT_UPSTREAM_ERROR', '上游返回了无法解析的内容');
  }
}

function authFailure(info) {
  return info.code === 'MISSING_API_KEY' || info.status === 401 || info.status === 403;
}

async function call(tool, args, ctx) {
  const res = await ctx.mcp.call(tool, args);
  if (!res?.isError) return payload(res);
  const info = errorInfo(res);
  if (authFailure(info)) {
    fail('OBJECT_AUTH_REQUIRED', '需要有效的 Elsevier API Key，或当前订阅/机构权限不足');
  }
  if (info.status === 404) fail('OBJECT_NOT_FOUND', '上游未找到对应记录');
  fail('OBJECT_UPSTREAM_ERROR', info.message || '上游调用失败');
}

function searchRoot(data) {
  return data?.['search-results'] ?? data?.searchResults ?? data ?? {};
}

function entriesOf(data) {
  const root = searchRoot(data);
  return asList(root.entry ?? root.entries);
}

function eidOf(entry) {
  const eid = entry?.eid;
  return typeof eid === 'string' && EID_RE.test(eid) ? eid : null;
}

function doiOf(entry) {
  const doi = entry?.['prism:doi'] ?? entry?.doi;
  return typeof doi === 'string' && DOI_RE.test(doi) ? doi : null;
}

function authorNamesOf(entry) {
  return asList(entry?.author)
    .map((author) => {
      if (typeof author === 'string') return clean(author);
      const fullName = [author?.['given-name'], author?.surname].filter(Boolean).join(' ');
      return clean(author?.authname ?? fullName);
    })
    .filter(Boolean);
}

function authorIdOf(entry) {
  const id = asList(entry?.author)[0]?.authid;
  return id != null && AUTHOR_RE.test(String(id)) ? String(id) : null;
}

function affiliationIdOf(entry) {
  const id = asList(entry?.affiliation)[0]?.afid;
  return id != null && AFFILIATION_RE.test(String(id)) ? String(id) : null;
}

function yearOf(entry) {
  const date = clean(entry?.['prism:coverDate']);
  const match = /(\d{4})/.exec(date);
  return match ? match[1] : '';
}

function entryToResult(entry) {
  const eid = eidOf(entry);
  const title = clean(entry?.['dc:title'] ?? entry?.title) || '未命名文献';
  const authors = authorNamesOf(entry).slice(0, 3).join(', ');
  const venue = clean(entry?.['prism:publicationName'] ?? entry?.['prism:aggregationType']);
  const text = clean([title, authors, venue, yearOf(entry), eid].filter(Boolean).join(' · '));
  return { ref: `${PREFIX}@publication=${eid}`, text };
}

function publicationLinks(entry) {
  const eid = eidOf(entry);
  const links = {
    citation: { ref: `${PREFIX}@citation=${eid}`, text: '引文概览' },
  };
  const doi = doiOf(entry);
  if (doi) links.metric = { ref: `${PREFIX}@metric=doi:${doi}`, text: 'PlumX 指标' };
  const authorId = authorIdOf(entry);
  if (authorId) links.author = { ref: `${PREFIX}@profile=author:${authorId}`, text: '第一作者' };
  const affiliationId = affiliationIdOf(entry);
  if (affiliationId) {
    links.affiliation = {
      ref: `${PREFIX}@profile=affiliation:${affiliationId}`,
      text: '第一机构',
    };
  }
  return links;
}

async function loadPublication(eid, ctx) {
  const data = await call(TOOLS.search, { query: `EID(${eid})`, count: 1, start: 0 }, ctx);
  const entry = entriesOf(data).find((item) => eidOf(item) === eid);
  if (!entry) fail('OBJECT_NOT_FOUND', '未找到该 Scopus 文献');
  return { type: 'publication', data: entry, links: publicationLinks(entry) };
}

async function loadProfile(kind, id, ctx) {
  const isAuthor = kind === 'author';
  const tool = isAuthor ? TOOLS.authorSearch : TOOLS.affiliationSearch;
  const query = isAuthor ? `AU-ID(${id})` : `AF-ID(${id})`;
  const data = await call(tool, { query, count: 1, start: 0 }, ctx);
  const entry = entriesOf(data)[0];
  if (!entry) fail('OBJECT_NOT_FOUND', isAuthor ? '未找到该 Scopus 作者' : '未找到该 Scopus 机构');
  return { type: 'profile', data: { kind, record: entry } };
}

async function loadCitation(eid, ctx) {
  const data = await call(TOOLS.citation, { eid }, ctx);
  return {
    type: 'citation',
    data,
    links: {
      publication: { ref: `${PREFIX}@publication=${eid}`, text: '被引文献' },
    },
  };
}

async function loadMetric(doi, ctx) {
  const data = await call(TOOLS.plumx, { identifier: doi, id_type: 'doi' }, ctx);
  return { type: 'metric', data };
}

const LOADERS = {
  publication: loadPublication,
  author: (id, ctx) => loadProfile('author', id, ctx),
  affiliation: (id, ctx) => loadProfile('affiliation', id, ctx),
  citation: loadCitation,
  metric: loadMetric,
};

function parseAddress(address) {
  for (const [pattern, kind] of MATCHERS) {
    const match = pattern.exec(address);
    if (match) return { kind, id: match[1] };
  }
  fail('OBJECT_INVALID_REF', '无法解析 Scopus 地址');
}

export async function resolve(address, { signal } = {}, ctx) {
  if (signal?.aborted) fail('OBJECT_CANCELLED', '请求已取消');
  const target = parseAddress(String(address ?? ''));
  return LOADERS[target.kind](target.id, ctx);
}

function searchError(error) {
  return { kind: 'api', message: clean(error?.message) || '搜索失败' };
}

export const engine = {
  id: 'gateway.search:scopus-93da90a1',
  group: 'gateway.search',
  name: 'scopus',
  displayName: 'Scopus 文献检索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['deep learning medical image segmentation', 'graphene supercapacitor'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const keyword = clean(query);
      if (!keyword) {
        return { ok: false, latencyMs: 0, error: { kind: 'api', message: '查询不能为空' } };
      }
      try {
        if (options?.signal?.aborted) throw new Error('搜索已取消');
        const requested = Number(options?.recallLimit) || 10;
        const limit = Math.min(Math.max(requested, 1), 25);
        const data = await call(TOOLS.search, { query: keyword, count: limit, start: 0 }, ctx);
        const results = entriesOf(data)
          .filter((entry) => eidOf(entry))
          .slice(0, limit)
          .map(entryToResult);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return { ok: false, latencyMs: Date.now() - started, error: searchError(error) };
      }
    },
  },
};
