const ADAPTER_ID = 'github-official';
const REPO_PART = '[A-Za-z0-9_.-]+';
const REPOSITORY_REF = new RegExp(`^repository=(${REPO_PART})\\/(${REPO_PART})$`);
const ISSUE_REF = new RegExp(`^issue=(${REPO_PART})\\/(${REPO_PART})#(\\d+)$`);
const COMMIT_REF = new RegExp(`^commit=(${REPO_PART})\\/(${REPO_PART})@([0-9a-fA-F]{7,40})$`);
const FULL_NAME = new RegExp(`^${REPO_PART}\\/${REPO_PART}$`);

function fail(message, code) {
  throw Object.assign(new Error(message), { code: code || 'OBJECT_NOT_FOUND' });
}

function invalid(message) {
  fail(message || '未知地址', 'OBJECT_INVALID_REF');
}

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

function contentText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function parseJsonText(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
    if (!fenced) return null;
    try {
      return JSON.parse(fenced[1]);
    } catch {
      return null;
    }
  }
}

function extractResult(result) {
  if (result && result.structuredContent != null) return result.structuredContent;
  const text = contentText(result);
  const parsed = parseJsonText(text);
  return parsed == null ? (text.trim() || null) : parsed;
}

function upstreamError(result, tool) {
  const text = contentText(result).trim();
  const message = text || `上游工具 ${tool} 调用失败`;
  let code = 'OBJECT_UPSTREAM_ERROR';
  if (/401|403|unauthor|forbidden|token|credential|authentication/i.test(message)) {
    code = 'OBJECT_AUTH_REQUIRED';
  } else if (/404|not[ _-]?found/i.test(message)) {
    code = 'OBJECT_NOT_FOUND';
  }
  return Object.assign(new Error(message), { code });
}

async function callTool(ctx, name, args) {
  const result = await ctx.mcp.call(name, args);
  if (!result || result.isError) throw upstreamError(result, name);
  const output = extractResult(result);
  if (output == null) fail(`上游工具 ${name} 返回空结果`, 'OBJECT_UPSTREAM_ERROR');
  return output;
}

function repoMatches(item, fullName) {
  return Boolean(
    item
    && typeof item.full_name === 'string'
    && item.full_name.toLowerCase() === fullName.toLowerCase(),
  );
}

async function fetchRepository(owner, repo, ctx) {
  const fullName = `${owner}/${repo}`;
  const raw = await callTool(ctx, 'search_repositories', { query: `repo:${fullName}` });
  const items = Array.isArray(raw) ? raw : raw && raw.items;
  if (!Array.isArray(items)) fail('仓库搜索响应格式异常', 'OBJECT_UPSTREAM_ERROR');
  const hit = items.find((item) => repoMatches(item, fullName));
  if (!hit) fail(`仓库 ${fullName} 不存在或当前凭据无权访问`);
  return hit;
}

function unwrapIssue(raw) {
  const obj = asObject(raw);
  if (!obj) return null;
  return asObject(obj.issue) || obj;
}

async function fetchIssue(owner, repo, number, ctx) {
  const raw = await callTool(ctx, 'issue_read', {
    method: 'get',
    owner,
    repo,
    issue_number: number,
  });
  const issue = unwrapIssue(raw);
  if (!issue) fail('Issue 响应格式异常', 'OBJECT_UPSTREAM_ERROR');
  if (Number(issue.number) !== number) fail('Issue 编号与响应不一致', 'OBJECT_UPSTREAM_ERROR');
  if (issue.pull_request) fail(`${owner}/${repo}#${number} 是 Pull Request，不是 Issue`);
  return issue;
}

async function fetchCommit(owner, repo, sha, ctx) {
  const raw = await callTool(ctx, 'get_commit', { owner, repo, sha });
  const commit = asObject(raw);
  if (!commit || typeof commit.sha !== 'string' || !commit.sha.toLowerCase().startsWith(sha.toLowerCase())) {
    fail('Commit 响应缺少匹配的 SHA', 'OBJECT_UPSTREAM_ERROR');
  }
  return commit;
}

function repositoryLink(owner, repo) {
  const fullName = `${owner}/${repo}`;
  return { ref: `${ADAPTER_ID}@repository=${fullName}`, text: fullName };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') invalid('地址必须是字符串');

  let match = REPOSITORY_REF.exec(address);
  if (match) {
    const data = await fetchRepository(match[1], match[2], ctx);
    return { type: 'repository', data };
  }

  match = ISSUE_REF.exec(address);
  if (match) {
    const number = Number(match[3]);
    if (!Number.isSafeInteger(number) || number < 1) invalid('Issue 编号无效');
    const data = await fetchIssue(match[1], match[2], number, ctx);
    return { type: 'issue', data, links: { repository: repositoryLink(match[1], match[2]) } };
  }

  match = COMMIT_REF.exec(address);
  if (match) {
    const data = await fetchCommit(match[1], match[2], match[3], ctx);
    return { type: 'commit', data, links: { repository: repositoryLink(match[1], match[2]) } };
  }

  invalid('未知地址');
}

function oneLine(value, maxLength) {
  const text = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

function normalizeLimit(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1) return 10;
  return Math.min(Math.floor(n), 30);
}

function repoResult(item) {
  const fullName = item && typeof item.full_name === 'string' ? item.full_name : '';
  if (!FULL_NAME.test(fullName)) return null;
  const description = oneLine(item.description || '无描述', 240);
  return {
    ref: `${ADAPTER_ID}@repository=${fullName}`,
    text: oneLine(`[repository] ${fullName} — ${description}`, 400),
  };
}

function issueFullName(item) {
  const apiUrl = typeof item.repository_url === 'string' ? item.repository_url : '';
  const apiMatch = /\/repos\/([^/]+)\/([^/]+)\/?$/.exec(apiUrl);
  if (apiMatch) return `${apiMatch[1]}/${apiMatch[2]}`;
  const htmlUrl = typeof item.html_url === 'string' ? item.html_url : '';
  const htmlMatch = /^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/issues\/\d+/.exec(htmlUrl);
  return htmlMatch ? `${htmlMatch[1]}/${htmlMatch[2]}` : null;
}

function issueResult(item) {
  if (!asObject(item) || item.pull_request) return null;
  const fullName = issueFullName(item);
  const number = Number(item.number);
  if (!fullName || !Number.isInteger(number) || number < 1) return null;
  const title = oneLine(item.title || '无标题', 220);
  const state = oneLine(item.state || 'unknown', 30);
  return {
    ref: `${ADAPTER_ID}@issue=${fullName}#${number}`,
    text: oneLine(`[issue] ${fullName}#${number} ${title} (${state})`, 400),
  };
}

async function runSearch(ctx, tool, query, mapper) {
  const raw = await callTool(ctx, tool, { query });
  const items = Array.isArray(raw) ? raw : raw && raw.items;
  if (!Array.isArray(items)) fail('搜索响应格式异常', 'OBJECT_UPSTREAM_ERROR');
  return items.map(mapper).filter(Boolean);
}

function combineResults(repos, issues, limit) {
  const out = [];
  for (let i = 0; i < Math.max(repos.length, issues.length); i += 1) {
    if (repos[i]) out.push(repos[i]);
    if (issues[i]) out.push(issues[i]);
  }
  return out.slice(0, limit);
}

function fulfilledOrEmpty(settled) {
  return settled.status === 'fulfilled' ? settled.value : [];
}

async function performSearch(query, limit, ctx) {
  const settled = await Promise.allSettled([
    runSearch(ctx, 'search_repositories', query, repoResult),
    runSearch(ctx, 'search_issues', query, issueResult),
  ]);
  const results = combineResults(fulfilledOrEmpty(settled[0]), fulfilledOrEmpty(settled[1]), limit);
  if (results.length === 0) {
    const rejected = settled.find((item) => item.status === 'rejected');
    if (rejected) throw rejected.reason;
  }
  return results;
}

function errorMessage(error, fallback) {
  const message = error && typeof error.message === 'string' ? error.message : '';
  return oneLine(message, 500) || fallback;
}

export const engine = {
  id: 'gateway.search:github-official',
  group: 'gateway.search',
  name: 'github-official',
  displayName: 'GitHub 仓库与 Issue',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: [
      'github mcp server',
      'repo:github/github-mcp-server is:issue is:open',
    ],
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const q = typeof query === 'string' ? query.trim() : '';
      if (!q) {
        return { ok: false, latencyMs: Date.now() - started, error: { kind: 'invalid', message: '查询不能为空' } };
      }
      try {
        const limit = normalizeLimit(options?.recallLimit);
        const results = await performSearch(q, limit, ctx);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: errorMessage(error, 'GitHub 搜索失败') },
        };
      }
    },
  },
};
