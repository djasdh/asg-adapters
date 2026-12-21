const ADAPTER = 'samugit83-redamon-e3607a17';
const OWNER = 'samugit83';
const REPO = 'redamon';
const AUTH_RE = /401|403|bad credentials|unauthorized|forbidden|requires authentication/i;
const NOT_FOUND_RE = /404|not found|does not exist/i;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function textOf(result) {
  const content = result && result.content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function classify(message) {
  if (AUTH_RE.test(message)) return fail(message, 'OBJECT_AUTH_REQUIRED');
  if (NOT_FOUND_RE.test(message)) return fail(message, 'OBJECT_NOT_FOUND');
  return fail(message);
}

function payloadOf(result) {
  if (!result) throw fail('上游返回空响应');
  const text = textOf(result);
  if (result.isError) throw classify(text || '上游工具返回错误');
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  if (!text) throw fail('上游返回空内容');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function normalizeError(error) {
  const known = ['OBJECT_AUTH_REQUIRED', 'OBJECT_NOT_FOUND', 'OBJECT_INVALID_REF'];
  if (error && known.includes(error.code)) return error;
  return classify(error && error.message ? error.message : String(error));
}

async function callUpstream(ctx, source, args) {
  try {
    return payloadOf(await ctx.mcp.call(source, args));
  } catch (error) {
    throw normalizeError(error);
  }
}

function asIssue(data, number) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw fail('issue 响应不是对象');
  }
  if (data.message && !data.title) throw classify(String(data.message));
  if (data.number !== number && !data.title) {
    throw fail(`未找到 issue #${number}`, 'OBJECT_NOT_FOUND');
  }
  return data;
}

function asPullRequest(data, number) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw fail('pull-request 响应不是对象');
  }
  if (data.message && !data.title) throw classify(String(data.message));
  if (data.number !== number && !data.title) {
    throw fail(`未找到 pull-request #${number}`, 'OBJECT_NOT_FOUND');
  }
  return data;
}

async function readIssue(number, ctx) {
  const raw = await callUpstream(ctx, 'redamon_get_issue', {
    owner: OWNER,
    repo: REPO,
    issue_number: number,
  });
  const data = asIssue(raw, number);
  if (data.pull_request) {
    return {
      type: 'issue',
      data,
      links: { pull_request: { ref: `${ADAPTER}@pull-request=${number}` } },
    };
  }
  return { type: 'issue', data };
}

async function readPullRequest(number, ctx) {
  const raw = await callUpstream(ctx, 'redamon_get_pull_request', {
    owner: OWNER,
    repo: REPO,
    pull_number: number,
  });
  return { type: 'pull-request', data: asPullRequest(raw, number) };
}

export async function resolve(address, _options, ctx) {
  const issue = /^issue=(\d+)$/.exec(address || '');
  if (issue) return readIssue(Number(issue[1]), ctx);
  const pull = /^pull-request=(\d+)$/.exec(address || '');
  if (pull) return readPullRequest(Number(pull[1]), ctx);
  throw fail('未知地址', 'OBJECT_INVALID_REF');
}

function oneLine(value) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
}

function toResult(item) {
  if (!item || typeof item !== 'object') return null;
  const number = Number(item.number);
  if (!Number.isInteger(number) || number <= 0) return null;
  const type = item.pull_request ? 'pull-request' : 'issue';
  const parts = [
    `#${number}`,
    oneLine(item.state),
    oneLine(item.title),
    oneLine(item.body).slice(0, 200),
    oneLine(item.html_url),
  ];
  return {
    ref: `${ADAPTER}@${type}=${number}`,
    text: parts.filter(Boolean).join(' | '),
  };
}

function searchItems(data) {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.items)) return data.items;
  return [];
}

async function runSearch(query, options, ctx) {
  const started = Date.now();
  try {
    const rawQuery = oneLine(query);
    if (!rawQuery) throw fail('查询不能为空');
    const scoped = /repo:samugit83\/redamon\b/i.test(rawQuery)
      ? rawQuery
      : `repo:${OWNER}/${REPO} ${rawQuery}`;
    const requested = Number(options && options.recallLimit) || 10;
    const limit = Math.min(Math.max(requested, 1), 30);
    const data = await callUpstream(ctx, 'redamon_search_issues', {
      query: scoped,
      sort: 'updated',
      order: 'desc',
      page: 1,
      perPage: limit,
    });
    const results = searchItems(data).map(toResult).filter(Boolean).slice(0, limit);
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: {
        kind: 'api',
        message: error && error.message ? error.message : '搜索失败',
      },
    };
  }
}

export const engine = {
  id: 'gateway.search:samugit83-redamon-e3607a17',
  group: 'gateway.search',
  name: 'samugit83-redamon-e3607a17',
  displayName: 'RedAmon GitHub 议题与拉取请求',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['cypher fix', 'Neo4j agent', 'pull request'],
    },
  ],
  runtime: { kind: 'search', search: runSearch },
};
