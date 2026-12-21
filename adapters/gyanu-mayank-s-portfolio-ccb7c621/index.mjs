const ADAPTER_ID = 'gyanu-mayank-s-portfolio-ccb7c621';
const PORTFOLIO_ADDRESS = 'portfolio=main';
const PORTFOLIO_REF = `${ADAPTER_ID}@${PORTFOLIO_ADDRESS}`;
const PORTFOLIO_TOOL = 'gyanu_portfolio';
const PRS_TOOL = 'gyanu_recent_prs';

const PROJECT_KEYS = new Set([
  'projects',
  'featuredprojects',
  'selectedprojects',
  'portfolioProjects'.toLowerCase()
]);

const PR_KEYS = new Set([
  'pullrequests',
  'recentpullrequests',
  'mergedpullrequests',
  'recentmergedpullrequests',
  'prs',
  'recentprs',
  'mergedprs',
  'contributions',
  'recentcontributions'
]);

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function invalidRef() {
  return fail('地址格式无效，应为 portfolio=main、project=<slug> 或 pull-request=<number>', 'OBJECT_INVALID_REF');
}

function decodePart(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function normalizeKey(value) {
  return String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function slugify(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function compactText(value, maxLength = 900) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

function errorMessage(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content.find((item) => item?.type === 'text')?.text;
  return typeof text === 'string' && text.trim() ? text.trim() : '上游工具返回错误';
}

function readResult(result) {
  if (result?.structuredContent !== undefined && result?.structuredContent !== null) {
    return result.structuredContent;
  }
  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content.find((item) => item?.type === 'text')?.text;
  if (typeof text !== 'string') return null;
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function callTool(ctx, name, args) {
  let result;
  try {
    result = await ctx.mcp.call(name, args);
  } catch (error) {
    throw fail(`调用上游工具失败：${error?.message ?? error}`, 'UPSTREAM_ERROR');
  }
  if (!result || result.isError) {
    const message = errorMessage(result);
    const code = /auth|unauthor|forbidden|401|403|token/i.test(message)
      ? 'OBJECT_AUTH_REQUIRED'
      : 'UPSTREAM_ERROR';
    throw fail(message, code);
  }
  const data = readResult(result);
  if (data === null || data === undefined) {
    throw fail('上游工具未返回可用数据', 'UPSTREAM_ERROR');
  }
  return data;
}

function findArrayByKey(value, keys, depth = 0) {
  if (Array.isArray(value)) return depth === 0 ? value : null;
  if (!value || typeof value !== 'object' || depth > 3) return null;
  for (const [key, child] of Object.entries(value)) {
    if (keys.has(normalizeKey(key)) && Array.isArray(child)) return child;
  }
  for (const child of Object.values(value)) {
    if (child && typeof child === 'object' && !Array.isArray(child)) {
      const found = findArrayByKey(child, keys, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

function projectsFrom(portfolio) {
  return findArrayByKey(portfolio, PROJECT_KEYS) ?? [];
}

function projectKey(project) {
  if (!project || typeof project !== 'object') return '';
  const raw = project.slug ?? project.id ?? project.name ?? project.title;
  return slugify(raw);
}

function prNumber(pr) {
  if (!pr || typeof pr !== 'object') return null;
  const direct = pr.number ?? pr.prNumber ?? pr.pr_number;
  if (/^\d+$/.test(String(direct ?? ''))) return Number(direct);
  const url = pr.url ?? pr.html_url ?? pr.link ?? '';
  const match = /\/(\d+)(?:[/?#]|$)/.exec(String(url));
  return match ? Number(match[1]) : null;
}

function pullRequestsFrom(data) {
  if (Array.isArray(data)) return data;
  if (prNumber(data) !== null) return [data];
  return findArrayByKey(data, PR_KEYS) ?? [];
}

function parseAddress(address) {
  const text = String(address ?? '');
  if (text === PORTFOLIO_ADDRESS) return { type: 'portfolio' };
  let match = /^project=(.+)$/.exec(text);
  if (match) return { type: 'project', id: decodePart(match[1]) };
  match = /^pull-request=(\d+)$/.exec(text);
  if (match) return { type: 'pull-request', id: Number(match[1]) };
  throw invalidRef();
}

async function fetchPortfolio(ctx) {
  const data = await callTool(ctx, PORTFOLIO_TOOL, {});
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw fail('上游作品集数据不是对象', 'UPSTREAM_ERROR');
  }
  return data;
}

async function resolvePortfolio(signal, ctx) {
  if (signal?.aborted) throw fail('请求已取消', 'ABORTED');
  return { type: 'portfolio', data: await fetchPortfolio(ctx) };
}

async function resolveProject(id, signal, ctx) {
  if (signal?.aborted) throw fail('请求已取消', 'ABORTED');
  const portfolio = await fetchPortfolio(ctx);
  const wanted = slugify(id);
  const project = projectsFrom(portfolio).find((item) => {
    return item && typeof item === 'object' && slugify(projectKey(item)) === wanted;
  });
  if (!project) throw fail(`未找到项目：${id}`, 'OBJECT_NOT_FOUND');
  return {
    type: 'project',
    data: project,
    links: { portfolio: { ref: PORTFOLIO_REF, text: '所属作品集' } }
  };
}

async function resolvePullRequest(id, signal, ctx) {
  if (signal?.aborted) throw fail('请求已取消', 'ABORTED');
  const data = await callTool(ctx, PRS_TOOL, {});
  const pr = pullRequestsFrom(data).find((item) => prNumber(item) === id);
  if (!pr) throw fail(`未找到 Pull Request：#${id}`, 'OBJECT_NOT_FOUND');
  return {
    type: 'pull-request',
    data: pr,
    links: { portfolio: { ref: PORTFOLIO_REF, text: '所属作品集' } }
  };
}

export async function resolve(address, { signal } = {}, ctx) {
  const parsed = parseAddress(address);
  if (parsed.type === 'portfolio') return resolvePortfolio(signal, ctx);
  if (parsed.type === 'project') return resolveProject(parsed.id, signal, ctx);
  return resolvePullRequest(parsed.id, signal, ctx);
}

function isPrimitive(value) {
  return ['string', 'number', 'boolean'].includes(typeof value);
}

function pushPrimitive(value, out) {
  const text = String(value ?? '').trim();
  if (text) out.push(text);
  return out;
}

function flattenList(list, out, depth) {
  for (const item of list.slice(0, 40)) flattenValue(item, out, depth + 1);
  return out;
}

function flattenObject(object, out, depth) {
  for (const child of Object.values(object)) flattenValue(child, out, depth + 1);
  return out;
}

function flattenValue(value, out = [], depth = 0) {
  if (out.length >= 200 || depth > 6 || value === null || value === undefined) return out;
  if (isPrimitive(value)) return pushPrimitive(value, out);
  if (Array.isArray(value)) return flattenList(value, out, depth);
  return flattenObject(value, out, depth);
}

function projectDoc(project) {
  const key = projectKey(project);
  if (!key) return null;
  const text = compactText(`project ${flattenValue(project).join(' ')}`, 900);
  return { ref: `${ADAPTER_ID}@project=${encodeURIComponent(key)}`, text };
}

function pullRequestDoc(pr) {
  const number = prNumber(pr);
  if (number === null) return null;
  const text = compactText(`pull request merged #${number} ${flattenValue(pr).join(' ')}`, 900);
  return { ref: `${ADAPTER_ID}@pull-request=${number}`, text };
}

function buildDocs(portfolio, prData) {
  const docs = [{
    ref: PORTFOLIO_REF,
    text: compactText(`portfolio ${flattenValue(portfolio).join(' ')}`, 1600)
  }];
  for (const project of projectsFrom(portfolio)) {
    const doc = projectDoc(project);
    if (doc) docs.push(doc);
  }
  for (const pr of pullRequestsFrom(prData)) {
    const doc = pullRequestDoc(pr);
    if (doc) docs.push(doc);
  }
  return docs.filter((doc) => doc.text);
}

function countOccurrences(haystack, needle) {
  return haystack.split(needle).length - 1;
}

function rankDocs(docs, query, limit) {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
  if (!terms.length) return [];
  const scored = [];
  for (const doc of docs) {
    const haystack = doc.text.toLowerCase();
    let score = 0;
    let matched = true;
    for (const term of terms) {
      const count = countOccurrences(haystack, term);
      if (!count) {
        matched = false;
        break;
      }
      score += Math.min(count, 5);
    }
    if (matched) scored.push({ ...doc, score });
  }
  scored.sort((left, right) => right.score - left.score);
  return scored.slice(0, limit).map(({ ref, text }) => ({ ref, text }));
}

function resultLimit(options) {
  const requested = Number(options?.recallLimit);
  if (!Number.isFinite(requested) || requested < 1) return 10;
  return Math.min(Math.floor(requested), 20);
}

async function runSearch(query, options, ctx) {
  if (options?.signal?.aborted) throw fail('请求已取消', 'ABORTED');
  const normalizedQuery = compactText(query, 200);
  if (!normalizedQuery) throw fail('搜索关键词不能为空', 'SEARCH_QUERY_REQUIRED');
  const [portfolio, prData] = await Promise.all([
    fetchPortfolio(ctx),
    callTool(ctx, PRS_TOOL, {})
  ]);
  if (options?.signal?.aborted) throw fail('请求已取消', 'ABORTED');
  const docs = buildDocs(portfolio, prData);
  return rankDocs(docs, normalizedQuery, resultLimit(options));
}

export const engine = {
  id: 'gateway.search:gyanu-mayank-s-portfolio-ccb7c621',
  group: 'gateway.search',
  name: 'gyanu-mayank-s-portfolio-ccb7c621',
  displayName: 'Gyanu Mayank 作品集',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['RAG project', 'merged pull requests', 'backend systems']
  }],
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
          error: { kind: 'api', message: error?.message ?? '搜索失败' }
        };
      }
    }
  }
};
