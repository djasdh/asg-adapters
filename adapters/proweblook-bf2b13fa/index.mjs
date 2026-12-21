const ADAPTER = 'proweblook-bf2b13fa';
const AUTH_RE = /api[\s_-]?key|unauthor|forbidden|401|403|auth/i;
const RESULT_KEYS = ['results', 'organic_results', 'items', 'serp_results'];

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function errorMessage(error) {
  return error && typeof error.message === 'string' ? error.message : String(error);
}

function authCode(message) {
  return AUTH_RE.test(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR';
}

function toolErrorText(result) {
  const text = result?.content?.[0]?.text;
  return typeof text === 'string' && text.trim() ? text.trim() : '上游读取失败';
}

function parsePayload(result) {
  if (!result) throw fail('OBJECT_UPSTREAM_ERROR', '上游无响应');
  if (result.isError) {
    const message = toolErrorText(result);
    throw fail(authCode(message), message);
  }
  if (result.structuredContent != null) return result.structuredContent;
  const text = result.content?.[0]?.text;
  if (typeof text !== 'string' || !text.trim()) {
    throw fail('OBJECT_UPSTREAM_ERROR', '上游返回空结果');
  }
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function callUpstream(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    const message = errorMessage(error);
    throw fail(authCode(message), message);
  }
  return parsePayload(result);
}

function decodeRefPart(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw fail('OBJECT_INVALID_REF', '引用编码无效');
  }
}

function firstArray(root) {
  if (root === null) return null;
  if (typeof root !== 'object') return null;
  for (const key of RESULT_KEYS) {
    if (Array.isArray(root[key])) return root[key];
  }
  return null;
}

function extractResults(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload === null) return [];
  if (typeof payload !== 'object') return [];
  const direct = firstArray(payload);
  if (direct) return direct;
  return firstArray(payload.data) || [];
}

function textOf(value) {
  if (value == null) return '';
  return String(value).replace(/\s+/g, ' ').trim();
}

function field(item, names) {
  if (item === null || typeof item !== 'object') return '';
  for (const name of names) {
    const value = textOf(item[name]);
    if (value) return value;
  }
  return '';
}

function candidate(query, item, index) {
  const title = field(item, ['title', 'name']);
  const url = field(item, ['link', 'url', 'href']);
  const snippet = field(item, ['snippet', 'description', 'summary']);
  const text = [title, url, snippet].filter(Boolean).join(' | ') || `Google SERP 结果 ${index + 1}`;
  return {
    ref: `${ADAPTER}@search-result=${encodeURIComponent(query)}:${index + 1}`,
    text
  };
}

function resultLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 10;
  return Math.min(Math.floor(number), 20);
}

async function resolveEmail(rawEmail, ctx) {
  const email = decodeRefPart(rawEmail);
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) {
    throw fail('OBJECT_INVALID_REF', '邮箱地址格式无效');
  }
  const data = await callUpstream(ctx, 'verify_email', { email });
  return { type: 'email', data };
}

async function resolveSearchResult(rawQuery, position, ctx) {
  const query = decodeRefPart(rawQuery).trim();
  if (!query) throw fail('OBJECT_INVALID_REF', '搜索查询为空');
  const payload = await callUpstream(ctx, 'google_serp', { query });
  const items = extractResults(payload);
  if (position > items.length) {
    throw fail('OBJECT_NOT_FOUND', '未找到指定序号的搜索结果');
  }
  return {
    type: 'search-result',
    data: {
      query,
      position,
      result: items[position - 1]
    }
  };
}

export async function resolve(address, _options, ctx) {
  const emailMatch = /^email=(.+)$/.exec(address);
  if (emailMatch) return resolveEmail(emailMatch[1], ctx);
  const serpMatch = /^search-result=([^:]+):([1-9]\d*)$/.exec(address);
  if (serpMatch) return resolveSearchResult(serpMatch[1], Number(serpMatch[2]), ctx);
  throw fail('OBJECT_INVALID_REF', '未知或不支持的对象地址');
}

export const engine = {
  id: 'gateway.search:proweblook-bf2b13fa',
  group: 'gateway.search',
  name: 'proweblook-bf2b13fa',
  displayName: 'ProWebLook Google SERP',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['ProWebLook MCP', 'OpenAI']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const normalizedQuery = typeof query === 'string' ? query.trim() : '';
        if (!normalizedQuery) throw fail('SEARCH_INVALID_QUERY', '搜索查询不能为空');
        const payload = await callUpstream(ctx, 'google_serp', { query: normalizedQuery });
        const items = extractResults(payload);
        const limit = resultLimit(options?.recallLimit);
        const results = items.slice(0, limit).map((item, index) => candidate(normalizedQuery, item, index));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: errorMessage(error) }
        };
      }
    }
  }
};
