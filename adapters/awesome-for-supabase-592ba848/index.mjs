const ADAPTER = 'awesome-for-supabase-592ba848';

const TOOLS = {
  searchIssues: 'awesome_supabase_search_issues',
  getIssue: 'awesome_supabase_get_issue',
  getPullRequest: 'awesome_supabase_get_pull_request',
  getFileContents: 'awesome_supabase_get_file_contents',
};

const ISSUE_ADDRESS = /^issue=([^/#\s]+)\/([^/#\s]+)#(\d+)$/;
const PULL_ADDRESS = /^pull-request=([^/#\s]+)\/([^/#\s]+)#(\d+)$/;
const FILE_ADDRESS = /^file=([^/\s]+)\/([^/\s]+)\/([^?]+)(?:\?ref=([^\s]+))?$/;
const GITHUB_URL = /https?:\/\/(?:api\.)?github\.com\/(?:repos\/)?([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/(issues|pulls|pull)\/(\d+)/gi;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function responseText(response) {
  const parts = Array.isArray(response?.content) ? response.content : [];
  return parts
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function textFromResponse(response) {
  const text = responseText(response);
  if (!text) throw fail('OBJECT_INVALID_RESPONSE', '上游没有返回可读取的文本内容');
  return text;
}

function upstreamFailure(message, what) {
  const detail = message || '上游未提供错误详情';
  if (/not connected|not authenticated|unauthori[sz]ed|forbidden|\b401\b|\b403\b|token|oauth|permission/i.test(detail)) {
    return fail('OBJECT_AUTH_REQUIRED', `${what}需要有效的 Awesome MCP 连接与 GitHub 授权：${detail}`);
  }
  if (/not found|\b404\b|does not exist/i.test(detail)) {
    return fail('OBJECT_NOT_FOUND', `${what}不存在或当前连接不可见：${detail}`);
  }
  return fail('OBJECT_UPSTREAM_ERROR', `${what}失败：${detail}`);
}

async function callTool(ctx, source, args, what) {
  let response;
  try {
    response = await ctx.mcp.call(source, args);
  } catch (error) {
    throw fail('OBJECT_UPSTREAM_ERROR', `${what}失败：${error?.message || String(error)}`);
  }
  if (response?.isError) throw upstreamFailure(responseText(response), what);
  return textFromResponse(response);
}

async function readIssue(match, ctx) {
  const owner = match[1];
  const repo = match[2];
  const number = Number(match[3]);
  const repository = `${owner}/${repo}`;
  const text = await callTool(
    ctx,
    TOOLS.getIssue,
    { owner, repo, issueNumber: number },
    `读取 issue ${repository}#${number}`,
  );
  return { type: 'issue', data: { repository, number, text } };
}

async function readPullRequest(match, ctx) {
  const owner = match[1];
  const repo = match[2];
  const number = Number(match[3]);
  const repository = `${owner}/${repo}`;
  const text = await callTool(
    ctx,
    TOOLS.getPullRequest,
    { owner, repo, pullNumber: number },
    `读取拉取请求 ${repository}#${number}`,
  );
  return { type: 'pull-request', data: { repository, number, text } };
}

async function readFile(match, ctx) {
  const owner = match[1];
  const repo = match[2];
  const path = match[3];
  const ref = match[4] || null;
  const repository = `${owner}/${repo}`;
  const args = ref ? { owner, repo, path, ref } : { owner, repo, path };
  const text = await callTool(ctx, TOOLS.getFileContents, args, `读取文件 ${repository}/${path}`);
  return { type: 'file', data: { repository, path, ref, text } };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw fail('OBJECT_INVALID_REF', '未知地址');
  const issue = ISSUE_ADDRESS.exec(address);
  if (issue) return readIssue(issue, ctx);
  const pull = PULL_ADDRESS.exec(address);
  if (pull) return readPullRequest(pull, ctx);
  const file = FILE_ADDRESS.exec(address);
  if (file) return readFile(file, ctx);
  throw fail('OBJECT_INVALID_REF', '未知地址');
}

function lineContaining(text, index) {
  const start = text.lastIndexOf('\n', index) + 1;
  const next = text.indexOf('\n', index);
  const end = next === -1 ? text.length : next;
  return text.slice(start, end).replace(/\s+/g, ' ').trim();
}

function refsFromSearch(text) {
  const results = [];
  const seen = new Set();
  for (const match of text.matchAll(GITHUB_URL)) {
    const kind = match[3].toLowerCase() === 'issues' ? 'issue' : 'pull-request';
    const ref = `${ADAPTER}@${kind}=${match[1]}/${match[2]}#${Number(match[4])}`;
    if (seen.has(ref)) continue;
    seen.add(ref);
    results.push({ ref, text: lineContaining(text, match.index || 0) || match[0] });
  }
  return results;
}

export const engine = {
  id: 'gateway.search:awesome-for-supabase-592ba848',
  group: 'gateway.search',
  name: 'awesome-for-supabase-592ba848',
  displayName: 'Awesome MCP GitHub 问题与拉取请求',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['repo:microsoft/vscode is:issue is:open'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const text = await callTool(ctx, TOOLS.searchIssues, { query }, '搜索 GitHub 问题与拉取请求');
        const limit = Number.isInteger(options?.recallLimit) && options.recallLimit > 0 ? options.recallLimit : 20;
        const results = refsFromSearch(text).slice(0, limit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || String(error) },
        };
      }
    },
  },
};
