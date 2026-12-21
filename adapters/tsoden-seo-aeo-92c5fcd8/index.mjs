const ADAPTER_ID = 'tsoden-seo-aeo-92c5fcd8';

const TOOL = {
  projects: 'list_clients',
  account: 'get_account',
  visibility: 'get_answer_engine_visibility',
  movers: 'get_top_movers'
};

function makeError(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function invalidRef(message = '未知地址') {
  return makeError(message, 'OBJECT_INVALID_REF');
}

function contentText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function isAuthFailure(text) {
  return /(oauth|unauthori[sz]ed|sign[\s-]?in|access token|invalid token|401|登录|授权)/i.test(text);
}

function upstreamFailure(result) {
  const text = contentText(result).trim() || '上游工具返回错误';
  const code = isAuthFailure(text) ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR';
  return makeError(`上游读取失败：${text}`, code);
}

async function callUpstream(ctx, name, args) {
  try {
    return await ctx.mcp.call(name, args);
  } catch (error) {
    const message = String(error && error.message ? error.message : error);
    const status = error && error.status !== undefined ? String(error.status) : '';
    if (isAuthFailure(`${status} ${message}`)) {
      throw makeError('上游需要 Tsoden OAuth 授权', 'OBJECT_AUTH_REQUIRED');
    }
    throw makeError(`上游调用失败：${message}`, 'UPSTREAM_ERROR');
  }
}

function parsePayload(result) {
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = contentText(result).trim();
  if (!text) throw makeError('上游返回空结果', 'UPSTREAM_INVALID_RESPONSE');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function readUpstream(ctx, name, args) {
  const result = await callUpstream(ctx, name, args);
  if (!result || result.isError) throw upstreamFailure(result);
  return parsePayload(result);
}

function pickRows(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return null;
  for (const key of ['clients', 'projects', 'items', 'results']) {
    if (Array.isArray(data[key])) return data[key];
  }
  return Array.isArray(data.data) ? data.data : null;
}

async function listProjects(ctx) {
  const data = await readUpstream(ctx, TOOL.projects, {});
  const rows = pickRows(data);
  if (!rows) throw makeError('list_clients 响应格式无法识别', 'UPSTREAM_INVALID_RESPONSE');
  return rows.filter((row) => row && typeof row === 'object' && !Array.isArray(row));
}

function projectDomain(project) {
  return typeof project.domain === 'string' ? project.domain.trim() : '';
}

function projectName(project) {
  return typeof project.name === 'string' ? project.name.trim() : '';
}

function projectIdOrNull(project) {
  const id = project.id !== undefined ? project.id : project.client_id;
  return id === undefined || id === null || id === '' ? null : id;
}

function requireProjectId(project) {
  const id = projectIdOrNull(project);
  if (id === null) throw makeError('项目缺少可用标识', 'UPSTREAM_INVALID_RESPONSE');
  return id;
}

function normalizeDomain(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/[/?#].*$/, '')
    .replace(/\.$/, '');
}

function normalizeName(value) {
  return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function decodeTerm(raw) {
  try {
    const term = decodeURIComponent(raw).trim();
    if (!term) throw new Error('empty');
    return term;
  } catch {
    throw invalidRef('地址中的项目标识无效');
  }
}

async function resolveProject(ctx, term) {
  const projects = await listProjects(ctx);
  const domain = normalizeDomain(term);
  let matches = domain
    ? projects.filter((project) => normalizeDomain(projectDomain(project)) === domain)
    : [];
  if (matches.length === 0) {
    const name = normalizeName(term);
    matches = name
      ? projects.filter((project) => normalizeName(projectName(project)) === name)
      : [];
  }
  if (matches.length === 0) throw makeError(`未找到项目：${term}`, 'OBJECT_NOT_FOUND');
  if (matches.length > 1) throw makeError(`项目不唯一：${term}`, 'OBJECT_INVALID_REF');
  return matches[0];
}

function answerRef(project) {
  const term = projectDomain(project) || projectName(project);
  return term ? `${ADAPTER_ID}@answer=${encodeURIComponent(term)}` : null;
}

function keywordText(record) {
  for (const key of ['keyword', 'query', 'term', 'keyword_text']) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

function keywordRows(root) {
  const rows = [];
  const stack = [root];
  let visited = 0;
  while (stack.length && visited < 500) {
    const node = stack.pop();
    visited += 1;
    if (Array.isArray(node)) {
      for (const item of node) stack.push(item);
      continue;
    }
    if (!node || typeof node !== 'object') continue;
    if (keywordText(node) !== null) rows.push(node);
    for (const value of Object.values(node)) {
      if (value && typeof value === 'object') stack.push(value);
    }
  }
  return rows;
}

function findMover(data, keyword) {
  const wanted = keyword.toLowerCase().replace(/\s+/g, ' ');
  for (const row of keywordRows(data)) {
    const text = keywordText(row);
    if (text && text.toLowerCase().replace(/\s+/g, ' ') === wanted) return row;
  }
  return null;
}

async function readAccount(ctx) {
  const data = await readUpstream(ctx, TOOL.account, {});
  return { type: 'user', data };
}

async function readAnswer(rawTerm, ctx) {
  const project = await resolveProject(ctx, decodeTerm(rawTerm));
  const data = await readUpstream(ctx, TOOL.visibility, {
    client_id: requireProjectId(project)
  });
  return { type: 'answer', data };
}

async function readSearchResult(rawDomain, rawKeyword, ctx) {
  const domain = decodeTerm(rawDomain);
  const keyword = decodeTerm(rawKeyword);
  const project = await resolveProject(ctx, domain);
  const data = await readUpstream(ctx, TOOL.movers, {
    client_id: requireProjectId(project)
  });
  const row = findMover(data, keyword);
  if (!row) {
    throw makeError(`最近两次排名检查中未找到发生变动的关键词：${keyword}`, 'OBJECT_NOT_FOUND');
  }
  const ref = answerRef(project);
  return ref
    ? {
        type: 'search-result',
        data: row,
        links: { answer: { ref, text: '该项目的 AI 回答可见性' } }
      }
    : { type: 'search-result', data: row };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw invalidRef();
  if (address === 'user=account') return readAccount(ctx);

  const answer = /^answer=(.+)$/.exec(address);
  if (answer) return readAnswer(answer[1], ctx);

  const result = /^search-result=domain:([^;]+);keyword:(.+)$/.exec(address);
  if (result) return readSearchResult(result[1], result[2], ctx);

  throw invalidRef();
}

function wordList(query) {
  return String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
}

function matchesProject(project, words) {
  const haystack = `${projectName(project)} ${projectDomain(project)}`.toLowerCase();
  return words.every((word) => haystack.includes(word));
}

function cleanText(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function toCandidate(project) {
  const ref = answerRef(project);
  if (!ref || projectIdOrNull(project) === null) return null;
  const name = cleanText(projectName(project)) || '未命名项目';
  const domain = cleanText(projectDomain(project));
  return { ref, text: domain ? `${name} · ${domain}` : name };
}

export const engine = {
  id: 'gateway.search:tsoden-projects',
  group: 'gateway.search',
  name: 'tsoden-projects',
  displayName: 'Tsoden 已连接项目',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['tsoden', 'serp.tsoden.ai']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const words = wordList(query);
        if (words.length === 0) {
          return { ok: true, latencyMs: Date.now() - started, results: [] };
        }
        const requested = Number(options && options.recallLimit);
        const limit = Number.isInteger(requested) && requested > 0
          ? Math.min(requested, 50)
          : 10;
        const projects = await listProjects(ctx);
        const results = projects
          .filter((project) => matchesProject(project, words))
          .map(toCandidate)
          .filter(Boolean)
          .slice(0, limit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error && error.message ? error.message : '搜索失败' }
        };
      }
    }
  }
};
