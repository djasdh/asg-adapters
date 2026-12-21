const ADAPTER_ID = 'analyticstrend-d0359134';
const ENGINE_NAME = 'analyticstrend-d0359134';

const SOURCE = {
  listProjects: 'analyticstrend_list_projects',
  describeProject: 'analyticstrend_describe_project',
  getOverview: 'analyticstrend_get_overview',
  getTopEvents: 'analyticstrend_get_top_events',
};

function coded(code, message) {
  return Object.assign(new Error(message), { code });
}

function errorText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join(' ')
    .trim();
  return text || '上游读取失败';
}

function mapUpstreamError(message, allowNotFound) {
  const text = String(message || '上游读取失败');
  const lower = text.toLowerCase();
  if (/unauthor|forbidden|invalid[_ -]?token|401|403|bearer|sign in|authenticat/.test(lower)) {
    return coded('OBJECT_AUTH_REQUIRED', text);
  }
  if (allowNotFound && /not found|no such|unknown project|does not exist|404/.test(lower)) {
    return coded('OBJECT_NOT_FOUND', text);
  }
  return coded('OBJECT_UPSTREAM', text);
}

function parsePayload(result) {
  const structured = result?.structuredContent;
  if (structured !== undefined && structured !== null) return structured;
  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
  if (!text) throw coded('OBJECT_UPSTREAM', '上游未返回可解析的数据');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function callSource(key, args, ctx, allowNotFound) {
  let result;
  try {
    result = await ctx.mcp.call(key, args);
  } catch (error) {
    throw mapUpstreamError(error?.message ?? String(error), allowNotFound);
  }
  if (result?.isError) throw mapUpstreamError(errorText(result), allowNotFound);
  return parsePayload(result);
}

function rowsOf(value, keys) {
  if (Array.isArray(value)) return value;
  for (const key of keys) {
    const found = value?.[key];
    if (Array.isArray(found)) return found;
  }
  return [];
}

async function loadProjects(ctx) {
  const data = await callSource(SOURCE.listProjects, {}, ctx, false);
  return rowsOf(data, ['projects', 'items', 'results']).filter(
    (row) => row && typeof row.id === 'string' && row.id.length > 0,
  );
}

async function findProject(selector, ctx) {
  const projects = await loadProjects(ctx);
  const byId = projects.find((project) => project.id === selector);
  if (byId) return byId;

  const byName = projects.filter((project) => project.name === selector);
  if (byName.length === 1) return byName[0];
  if (byName.length > 1) {
    throw coded('OBJECT_AMBIGUOUS', `项目名不唯一，请改用项目 ID：${selector}`);
  }
  throw coded('OBJECT_NOT_FOUND', `未找到项目：${selector}`);
}

function decodePart(value, label) {
  if (!value) throw coded('OBJECT_INVALID_REF', `${label}不能为空`);
  try {
    return decodeURIComponent(value);
  } catch {
    throw coded('OBJECT_INVALID_REF', `${label}编码无效`);
  }
}

function makeRef(type, ...parts) {
  return `${ADAPTER_ID}@${type}=${parts.map((part) => encodeURIComponent(part)).join(':')}`;
}

function eventNameOf(row) {
  if (typeof row?.name === 'string') return row.name;
  if (typeof row?.event === 'string') return row.event;
  return null;
}

async function resolveProduct(selector, ctx) {
  const project = await findProject(selector, ctx);
  const data = await callSource(
    SOURCE.describeProject,
    { projectId: project.id },
    ctx,
    true,
  );
  return {
    type: 'product',
    data,
    links: {
      trend: {
        ref: makeRef('trend', project.id),
        text: `${project.name ?? project.id} 的概览与趋势`,
      },
    },
  };
}

async function resolveTrend(selector, ctx) {
  const project = await findProject(selector, ctx);
  const data = await callSource(SOURCE.getOverview, { projectId: project.id }, ctx, true);
  return {
    type: 'trend',
    data,
    links: {
      product: {
        ref: makeRef('product', project.id),
        text: `${project.name ?? project.id} 的项目信息`,
      },
    },
  };
}

async function resolveEvent(selector, encodedName, ctx) {
  const project = await findProject(selector, ctx);
  const name = decodePart(encodedName, '事件名');
  const payload = await callSource(SOURCE.getTopEvents, { projectId: project.id }, ctx, true);
  const rows = rowsOf(payload, ['topEvents', 'events', 'rows', 'items', 'results']);
  const found = rows.find((row) => eventNameOf(row) === name);
  if (!found) {
    throw coded('OBJECT_NOT_FOUND', `当前返回的事件中没有：${name}`);
  }
  return {
    type: 'event',
    data: {
      projectId: project.id,
      projectName: typeof project.name === 'string' ? project.name : null,
      ...found,
      name,
    },
    links: {
      product: {
        ref: makeRef('product', project.id),
        text: `${project.name ?? project.id} 的项目信息`,
      },
      trend: {
        ref: makeRef('trend', project.id),
        text: `${project.name ?? project.id} 的概览与趋势`,
      },
    },
  };
}

export async function resolve(address, _options, ctx) {
  const input = String(address ?? '');
  let match = /^product=([^:]+)$/.exec(input);
  if (match) return resolveProduct(decodePart(match[1], '项目选择符'), ctx);

  match = /^trend=([^:]+)$/.exec(input);
  if (match) return resolveTrend(decodePart(match[1], '项目选择符'), ctx);

  match = /^event=([^:]+):([^:]+)$/.exec(input);
  if (match) {
    return resolveEvent(decodePart(match[1], '项目选择符'), match[2], ctx);
  }

  throw coded('OBJECT_INVALID_REF', `未知地址：${input}`);
}

function projectLine(project) {
  const kind = typeof project.kind === 'string' ? project.kind : '未知类型';
  const name = typeof project.name === 'string' ? project.name : project.id;
  const text = `项目 ${name}，类型 ${kind}，ID ${project.id}`;
  return text.replace(/\s+/g, ' ').trim();
}

function projectMatches(project, terms) {
  const haystack = [project.id, project.name, project.kind, project.description]
    .filter((value) => typeof value === 'string')
    .join(' ')
    .toLowerCase();
  return terms.every((term) => haystack.includes(term));
}

function failure(startedAt, error) {
  return {
    ok: false,
    latencyMs: Date.now() - startedAt,
    error: { kind: 'api', message: String(error?.message ?? error) },
  };
}

async function runSearch(query, options, ctx) {
  const startedAt = Date.now();
  try {
    const text = String(query ?? '').trim();
    if (!text) return failure(startedAt, new Error('查询不能为空'));

    const requested = Number(options?.recallLimit);
    const limit =
      Number.isFinite(requested) && requested > 0 ? Math.min(Math.floor(requested), 50) : 10;
    const terms = text.toLowerCase().split(/\s+/).filter(Boolean);
    const projects = await loadProjects(ctx);
    const results = projects
      .filter((project) => projectMatches(project, terms))
      .slice(0, limit)
      .map((project) => ({
        ref: makeRef('product', project.id),
        text: projectLine(project),
      }));

    return { ok: true, latencyMs: Date.now() - startedAt, results };
  } catch (error) {
    return failure(startedAt, error);
  }
}

export const engine = {
  id: `gateway.search:${ENGINE_NAME}`,
  group: 'gateway.search',
  name: ENGINE_NAME,
  displayName: 'AnalyticsTrend 产品搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Demo', 'AnalyticsTrend', 'website'],
    },
  ],
  runtime: {
    kind: 'search',
    search: runSearch,
  },
};
