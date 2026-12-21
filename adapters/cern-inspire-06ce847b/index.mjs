const ADAPTER = 'cern-inspire-06ce847b';
const PREFIX = `${ADAPTER}@`;
const SEARCH_TOOL = 'cern_inspire_search_literature';
const PAPER_TOOL = 'cern_inspire_get_paper';
const METRIC_TOOL = 'cern_inspire_get_citation_summary';

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function pickText(obj, keys) {
  for (const key of keys) {
    const value = obj?.[key];
    if (typeof value === 'string' || typeof value === 'number') {
      const text = oneLine(value);
      if (text) return text;
    }
  }
  return '';
}

function recidOf(obj) {
  const value = obj?.recid ?? obj?.control_number;
  return value !== undefined && value !== null && /^\d+$/.test(String(value))
    ? String(value)
    : '';
}

function classifyError(message) {
  if (/auth|unauthor|401|403/i.test(message)) return 'OBJECT_AUTH_REQUIRED';
  if (/paper_not_found|not[_ ]found|404|not exist/i.test(message)) return 'OBJECT_NOT_FOUND';
  return '';
}

function toolErrorText(result) {
  const parts = [];
  for (const item of Array.isArray(result?.content) ? result.content : []) {
    if (typeof item?.text === 'string') parts.push(item.text);
  }
  if (isObject(result?.structuredContent) && typeof result.structuredContent.error === 'string') {
    parts.push(result.structuredContent.error);
  }
  return oneLine(parts.join(' ')).slice(0, 500) || '未提供错误信息';
}

function parseData(result) {
  const structured = result?.structuredContent;
  if (structured !== undefined && structured !== null) {
    return typeof structured === 'string' ? JSON.parse(structured) : structured;
  }
  const text = result?.content?.find?.((item) => typeof item?.text === 'string')?.text;
  if (typeof text !== 'string') throw new Error('上游响应缺少结构化内容');
  return JSON.parse(text);
}

async function callTool(tool, args, ctx) {
  const result = await ctx.mcp.call(tool, args);
  if (result?.isError) {
    const message = toolErrorText(result);
    const code = classifyError(message);
    throw Object.assign(new Error(`上游 ${tool} 读取失败：${message}`), code ? { code } : {});
  }
  return parseData(result);
}

function unwrapNamed(payload, keys) {
  if (!isObject(payload)) return payload;
  for (const key of keys) {
    if (isObject(payload[key])) return payload[key];
  }
  return payload;
}

function extractHits(payload) {
  const roots = [payload, payload?.data, payload?.page, payload?.result];
  for (const root of roots) {
    if (!isObject(root)) continue;
    const hits = [root.hits, root.results, root.papers, root.items].find(Array.isArray);
    if (hits) return { hits, totalCount: root.totalCount, nextPage: root.nextPage };
  }
  throw new Error('上游未返回论文列表');
}

function paperText(hit) {
  const title = pickText(hit, ['title', 'titleText']) || '未命名论文';
  const author = pickText(hit, ['firstAuthor', 'first_author', 'author']);
  const date = pickText(hit, ['date', 'earliest_date']);
  const arxiv = pickText(hit, ['arxivId', 'arxiv_id', 'arxiv']);
  const doi = pickText(hit, ['doi']);
  return [
    title,
    author && `第一作者 ${author}`,
    date,
    arxiv && `arXiv:${arxiv}`,
    doi && `DOI ${doi}`,
  ].filter(Boolean).join(' | ');
}

function hitToResult(hit) {
  const recid = recidOf(hit);
  if (!recid) return null;
  return { ref: `${PREFIX}paper=${recid}`, text: paperText(hit) };
}

async function resolvePaper(address, ctx) {
  const id = address.slice('paper='.length);
  if (!id || id.length > 300 || /\s/.test(id)) {
    throw invalidRef('论文地址无效，需提供 recid、arXiv ID 或 DOI');
  }
  const payload = await callTool(PAPER_TOOL, { paper: id }, ctx);
  const data = unwrapNamed(payload, ['paper', 'record', 'data']);
  if (!isObject(data) || Object.keys(data).length === 0) {
    throw new Error('上游论文记录格式无效');
  }
  const recid = recidOf(data);
  const links = recid
    ? { citations: { ref: `${PREFIX}citation=${recid}`, text: '施引文献' } }
    : {};
  return { type: 'paper', data, links };
}

function parseCitation(address) {
  const match = /^citation=(\d+)(?:&page=(\d+))?$/.exec(address);
  if (!match) throw invalidRef('引文集合地址无效，格式为 citation=<recid>[&page=<页码>]');
  const page = match[2] ? Number(match[2]) : 1;
  if (!Number.isSafeInteger(page) || page < 1) throw invalidRef('引文集合页码无效');
  return { recid: match[1], page };
}

function buildPageLinks(recid, page, nextPage, total, size) {
  const links = {};
  const next = Number(nextPage);
  if (Number.isFinite(next) && next > 0) {
    links.next = { ref: `${PREFIX}citation=${recid}&page=${next}`, text: '下一页' };
  } else if (total > page * size && page * size < 10000) {
    links.next = { ref: `${PREFIX}citation=${recid}&page=${page + 1}`, text: '下一页' };
  }
  if (page > 1) {
    links.prev = { ref: `${PREFIX}citation=${recid}&page=${page - 1}`, text: '上一页' };
  }
  return links;
}

async function resolveCitation(address, ctx) {
  const { recid, page } = parseCitation(address);
  const size = 25;
  const payload = await callTool(
    SEARCH_TOOL,
    { query: `citedby:recid:${recid}`, sort: 'mostrecent', page, size },
    ctx,
  );
  const { hits, totalCount, nextPage } = extractHits(payload);
  const items = hits.map(hitToResult).filter(Boolean);
  if (hits.length > 0 && items.length === 0) {
    throw new Error('上游论文记录缺少 recid，无法生成引用');
  }
  const data = { items, page, size };
  if (totalCount !== undefined && totalCount !== null) data.totalCount = totalCount;
  const links = buildPageLinks(recid, page, nextPage, Number(totalCount) || 0, size);
  return { type: 'citation', data, links };
}

function parseMetric(address) {
  const match = /^metric=(author|query):(.+)$/.exec(address);
  if (!match) throw invalidRef('指标地址无效，格式为 metric=author:<标识> 或 metric=query:<查询>');
  const mode = match[1];
  const value = match[2].trim();
  if (!value || value.length > 500) throw invalidRef('指标查询内容为空或过长');
  if (mode === 'author' && /\s/.test(value)) throw invalidRef('作者标识不能包含空白字符');
  return { mode, value };
}

async function resolveMetric(address, ctx) {
  const { mode, value } = parseMetric(address);
  const args = mode === 'author' ? { author: value } : { query: value };
  const payload = await callTool(METRIC_TOOL, args, ctx);
  const data = unwrapNamed(payload, ['summary', 'metric', 'data']);
  if (!isObject(data) || Object.keys(data).length === 0) {
    throw new Error('上游引用指标响应格式无效');
  }
  return { type: 'metric', data };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw invalidRef('对象地址必须是字符串');
  if (address.startsWith('paper=')) return resolvePaper(address, ctx);
  if (address.startsWith('citation=')) return resolveCitation(address, ctx);
  if (address.startsWith('metric=')) return resolveMetric(address, ctx);
  throw invalidRef('未知的 INSPIRE 对象地址');
}

async function runSearch(query, options, ctx) {
  const text = typeof query === 'string' ? query.trim() : '';
  if (!text) throw new Error('查询不能为空');
  const requested = Number(options?.recallLimit);
  const size = Number.isFinite(requested)
    ? Math.min(50, Math.max(1, Math.trunc(requested)))
    : 10;
  options?.signal?.throwIfAborted?.();
  const payload = await callTool(SEARCH_TOOL, { query: text, size }, ctx);
  options?.signal?.throwIfAborted?.();
  const { hits } = extractHits(payload);
  const results = hits.map(hitToResult).filter(Boolean);
  if (hits.length > 0 && results.length === 0) {
    throw new Error('上游论文记录缺少 recid，无法生成搜索结果引用');
  }
  return results;
}

export const engine = {
  id: 'gateway.search:cern-inspire-06ce847b',
  group: 'gateway.search',
  name: 'cern-inspire-06ce847b',
  displayName: 'INSPIRE-HEP 文献检索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['higgs boson', 'a Jane.Doe.1', 't higgs and topcite 500+'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const results = await runSearch(query, options, ctx);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: oneLine(error?.message) || 'INSPIRE 检索失败' },
        };
      }
    },
  },
};
