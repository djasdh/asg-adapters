const ADAPTER_ID = 'io-github-johnisanerd-google-scholar-2714774e';
const TOOL = 'johnvc--google-scholar-api';
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function makeRef(type, id) {
  return `${ADAPTER_ID}@${type}=${id}`;
}

function authCode(message) {
  return /unauthor|forbidden|\bauth(?:entication|orization)?\b|invalid token|missing token|\b401\b|\b403\b/i.test(message)
    ? 'OBJECT_AUTH_REQUIRED'
    : undefined;
}

function contentText(content) {
  if (!Array.isArray(content)) return null;
  const item = content.find((entry) => entry && entry.type === 'text' && typeof entry.text === 'string');
  return item ? item.text : null;
}

function decodePayload(raw) {
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    throw fail('上游响应不是有效的 JSON');
  }
}

function parseResult(result) {
  if (result && result.isError) {
    const message = contentText(result.content) || '上游调用失败';
    throw fail(message, authCode(message));
  }
  const raw = result?.structuredContent ?? contentText(result?.content);
  if (raw === null || raw === undefined) throw fail('上游响应为空');
  const data = decodePayload(raw);
  if (data && typeof data === 'object' && typeof data.error === 'string' && data.error) {
    throw fail(data.error, authCode(data.error));
  }
  return data;
}

async function api(query, ctx) {
  const result = await ctx.mcp.call(TOOL, { method: 'GET', path: '/search', query });
  return parseResult(result);
}

function assertData(data) {
  if (!data || typeof data !== 'object') throw fail('上游返回了无效数据');
  return data;
}

async function resolvePaper(id, ctx) {
  const data = assertData(await api({ mode: 'search', cluster: id }, ctx));
  if (Array.isArray(data.organic_results) && data.organic_results.length === 0) {
    throw fail('未找到论文', 'OBJECT_NOT_FOUND');
  }
  return {
    type: 'paper',
    data,
    links: {
      citation: { ref: makeRef('citation', id), text: '引用格式' }
    }
  };
}

async function resolveCitation(id, ctx) {
  const data = assertData(await api({ mode: 'cite', result_id: id }, ctx));
  return {
    type: 'citation',
    data,
    links: {
      paper: { ref: makeRef('paper', id), text: '对应论文' }
    }
  };
}

async function resolveProfile(id, ctx) {
  const data = assertData(await api({ mode: 'author_profile', author_id: id }, ctx));
  return { type: 'profile', data };
}

export async function resolve(address, { signal, version }, ctx) {
  const match = /^(paper|citation|profile)=([A-Za-z0-9_-]{1,128})$/.exec(address);
  if (!match) throw fail('未知地址，应为 paper、citation 或 profile 加合法 ID', 'OBJECT_INVALID_REF');
  const [, type, id] = match;
  if (type === 'paper') return resolvePaper(id, ctx);
  if (type === 'citation') return resolveCitation(id, ctx);
  return resolveProfile(id, ctx);
}

function normalizeText(...parts) {
  return parts
    .filter((part) => typeof part === 'string' && part.trim())
    .map((part) => part.replace(/\s+/g, ' ').trim())
    .join(' | ');
}

function paperText(item) {
  return normalizeText(item?.title, item?.snippet, item?.publication_info?.summary);
}

function toSearchResult(item) {
  const id = item?.result_id;
  if (typeof id !== 'string' || !ID_RE.test(id)) return null;
  const text = paperText(item);
  if (!text) return null;
  return { ref: makeRef('paper', id), text };
}

function organicItems(data) {
  return Array.isArray(data?.organic_results) ? data.organic_results : [];
}

function recallLimit(options) {
  const n = Number(options?.recallLimit);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), 20) : 10;
}

function searchFailure(started, kind, message) {
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: { kind, message }
  };
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: 'google_scholar',
  displayName: 'Google Scholar 论文搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'transformer attention',
        'author:smith source:nature'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const q = typeof query === 'string' ? query.trim() : '';
      if (!q) return searchFailure(started, 'validation', '查询不能为空');
      try {
        const data = assertData(await api({ mode: 'search', q }, ctx));
        const results = organicItems(data)
          .map(toSearchResult)
          .filter(Boolean)
          .slice(0, recallLimit(options));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        const kind = error?.code === 'OBJECT_AUTH_REQUIRED' ? 'auth' : 'api';
        return searchFailure(started, kind, error?.message || 'Google Scholar 搜索失败');
      }
    }
  }
};
