const ADAPTER = 'citepulse-3ddd325e';
const VERIFY_SOURCE = 'citepulse_verify_citation';
const SEARCH_SOURCE = 'citepulse_search_papers';
const ITEM_KEYS = ['results', 'papers', 'items', 'works', 'records', 'hits', 'documents', 'entries'];

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeDoi(value) {
  if (typeof value !== 'string') return '';
  let doi = value.trim();
  doi = doi.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '');
  doi = doi.replace(/^doi:\s*/i, '');
  return /^10\.\d{4,9}\/\S+$/i.test(doi) ? doi : '';
}

function parseJson(text, message) {
  try {
    return JSON.parse(text);
  } catch {
    throw Object.assign(new Error(message), { code: 'UPSTREAM_INVALID_RESPONSE' });
  }
}

function contentText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter(part => part && part.type === 'text' && typeof part.text === 'string')
    .map(part => part.text)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function callTool(ctx, source, args) {
  const result = await ctx.mcp.call(source, args);
  if (result?.isError) {
    const message = contentText(result) || result?.error?.message || '上游工具调用失败';
    const auth = /(401|402|403|unauthori[sz]ed|forbidden|payment|api[ _-]?key)/i.test(message);
    throw Object.assign(new Error(message.slice(0, 300)), {
      code: auth ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR'
    });
  }
  let data = result?.structuredContent;
  if (data == null) {
    const text = contentText(result);
    if (!text) throw Object.assign(new Error('上游未返回可解析的数据'), { code: 'UPSTREAM_INVALID_RESPONSE' });
    data = parseJson(text, '上游文本内容不是有效 JSON');
  }
  if (typeof data === 'string') {
    data = parseJson(data, '上游返回了非 JSON 文本');
  }
  return data;
}

function extractItems(data) {
  if (Array.isArray(data)) return data;
  if (!isObject(data)) return null;
  for (const key of ITEM_KEYS) {
    if (Array.isArray(data[key])) return data[key];
  }
  const nested = isObject(data.data) ? data.data : data.result;
  return isObject(nested) ? extractItems(nested) : null;
}

function itemDoi(item) {
  if (!isObject(item)) return '';
  return normalizeDoi(item.doi ?? item.DOI ?? item.ids?.doi ?? item.external_ids?.doi);
}

function firstText(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.replace(/\s+/g, ' ').trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return '';
}

function authorsText(authors) {
  if (typeof authors === 'string') return authors.replace(/\s+/g, ' ').trim();
  if (!Array.isArray(authors)) return '';
  return authors
    .map(author => {
      if (typeof author === 'string') return author;
      return firstText(author?.name, author?.display_name, author?.author?.display_name);
    })
    .filter(Boolean)
    .join(', ');
}

function paperText(item, doi) {
  const title = firstText(item.title, item.display_name, item.name);
  const authors = authorsText(item.authors ?? item.author);
  const year = firstText(item.year, item.publication_year, item.published_year);
  const venue = firstText(
    item.venue,
    item.journal,
    item.host_venue?.display_name,
    item.primary_location?.source?.display_name
  );
  return [title, authors, year, venue, `DOI: ${doi}`]
    .filter(Boolean)
    .join(' · ')
    .replace(/\s+/g, ' ')
    .slice(0, 800);
}

function searchLimit(options) {
  const raw = Number(options?.recallLimit);
  if (!Number.isFinite(raw)) return 10;
  return Math.min(25, Math.max(1, Math.trunc(raw)));
}

async function verifyDoi(doi, ctx) {
  const data = await callTool(ctx, VERIFY_SOURCE, { doi });
  if (!isObject(data)) {
    throw Object.assign(new Error('上游返回的引用凭证不是对象'), { code: 'UPSTREAM_INVALID_RESPONSE' });
  }
  return data;
}

async function findPaper(doi, ctx) {
  const data = await callTool(ctx, SEARCH_SOURCE, { query: doi, limit: 10 });
  const items = extractItems(data);
  if (!items) {
    throw Object.assign(new Error('上游搜索响应中没有结果列表'), { code: 'UPSTREAM_INVALID_RESPONSE' });
  }
  const wanted = doi.toLowerCase();
  const hit = items.find(item => itemDoi(item).toLowerCase() === wanted);
  if (!hit) {
    throw Object.assign(new Error('未在 CitePulse 论文搜索中找到该 DOI 对应的论文'), {
      code: 'OBJECT_NOT_FOUND'
    });
  }
  return hit;
}

function invalidRef() {
  return Object.assign(
    new Error('未知的 CitePulse 引用，应形如 citation=doi:10.xxxx/... 或 paper=doi:10.xxxx/...'),
    { code: 'OBJECT_INVALID_REF' }
  );
}

export async function resolve(address, { signal, version }, ctx) {
  const match = /^(citation|paper)=doi:(.+)$/.exec(String(address ?? '').trim());
  if (!match) throw invalidRef();
  const type = match[1];
  const doi = normalizeDoi(match[2]);
  if (!doi) throw invalidRef();

  if (type === 'citation') {
    const data = await verifyDoi(doi, ctx);
    return { type: 'citation', data };
  }

  const paper = await findPaper(doi, ctx);
  return {
    type: 'paper',
    data: paper,
    links: {
      citation: {
        ref: `${ADAPTER}@citation=doi:${doi}`,
        text: '查看引用核验凭证'
      }
    }
  };
}

function errorMessage(error) {
  const message = error instanceof Error ? error.message : String(error);
  return message.slice(0, 300);
}

export const engine = {
  id: 'gateway.search:citepulse-3ddd325e',
  group: 'gateway.search',
  name: 'citepulse-3ddd325e',
  displayName: 'CitePulse 论文',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Attention Is All You Need', 'retrieval augmented generation', '10.1038/nature12373']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const q = typeof query === 'string' ? query.trim() : '';
      if (!q) {
        return {
          ok: false,
          latencyMs: 0,
          error: { kind: 'validation', message: '查询不能为空' }
        };
      }

      try {
        const data = await callTool(ctx, SEARCH_SOURCE, { query: q, limit: searchLimit(options) });
        const items = extractItems(data);
        if (!items) {
          throw Object.assign(new Error('上游搜索响应中没有结果列表'), {
            code: 'UPSTREAM_INVALID_RESPONSE'
          });
        }

        const results = [];
        const seen = new Set();
        for (const item of items) {
          const doi = itemDoi(item);
          if (!doi) continue;
          const ref = `${ADAPTER}@paper=doi:${doi}`;
          if (seen.has(ref)) continue;
          seen.add(ref);
          results.push({ ref, text: paperText(item, doi) });
        }
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: error?.code === 'OBJECT_AUTH_REQUIRED' ? 'auth' : 'api',
            message: errorMessage(error)
          }
        };
      }
    }
  }
};
