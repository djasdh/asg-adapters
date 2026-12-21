const ADAPTER = 'rationalbloks-e1c4ac45';
const ENGINE_NAME = ADAPTER;
const ENGINE_ID = `gateway.search:${ENGINE_NAME}`;

function codedError(message, code) {
  return Object.assign(new Error(message), { code });
}

function isAuthMessage(message) {
  return /api key|authorization|unauthorized|forbidden|rb_sk_|401|403/i.test(message);
}

function messageOf(result) {
  const item = Array.isArray(result?.content)
    ? result.content.find((part) => part && part.type === 'text')
    : null;
  return String(item?.text ?? '上游调用失败').trim();
}

function parsePayload(result) {
  if (result?.isError) {
    const message = messageOf(result);
    throw codedError(message, isAuthMessage(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_READ_FAILED');
  }
  if (result?.structuredContent !== undefined && result?.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = messageOf(result);
  try {
    return JSON.parse(text);
  } catch {
    throw codedError('上游返回内容不是可解析的 JSON', 'OBJECT_READ_FAILED');
  }
}

async function callUpstream(ctx, tool, args) {
  const result = await ctx.mcp.call(tool, args);
  return parsePayload(result);
}

function parseAddress(address) {
  const match = /^(api|schema|deployment)=([A-Za-z0-9._:-]+)$/.exec(String(address ?? ''));
  if (!match) throw codedError('未知或非法的 RationalBloks 对象地址', 'OBJECT_INVALID_REF');
  return { type: match[1], id: match[2] };
}

function assertFound(data) {
  if (data === null || data === undefined) {
    throw codedError('上游未找到指定对象', 'OBJECT_NOT_FOUND');
  }
  if (typeof data === 'object' && !Array.isArray(data) && Object.keys(data).length === 0) {
    throw codedError('上游未找到指定对象', 'OBJECT_NOT_FOUND');
  }
  return data;
}

function apiLinks(projectId) {
  return {
    schema: {
      ref: `${ADAPTER}@schema=${projectId}`,
      text: '读取该项目的 Schema'
    }
  };
}

async function resolveApi(id, ctx) {
  const data = assertFound(await callUpstream(ctx, 'get_project', { project_id: id }));
  return { type: 'api', data, links: apiLinks(id) };
}

async function resolveSchema(id, ctx) {
  const data = assertFound(await callUpstream(ctx, 'get_schema', { project_id: id }));
  return {
    type: 'schema',
    data,
    links: {
      api: {
        ref: `${ADAPTER}@api=${id}`,
        text: '读取该 Schema 所属的 API 项目'
      }
    }
  };
}

function deploymentLinks(data) {
  const projectId = data?.project_id ?? data?.projectId;
  if (typeof projectId !== 'string' && typeof projectId !== 'number') return undefined;
  return {
    api: {
      ref: `${ADAPTER}@api=${projectId}`,
      text: '读取该任务所属的 API 项目'
    },
    schema: {
      ref: `${ADAPTER}@schema=${projectId}`,
      text: '读取该任务所属项目的 Schema'
    }
  };
}

async function resolveDeployment(id, ctx) {
  const data = assertFound(await callUpstream(ctx, 'get_job_status', { job_id: id }));
  const links = deploymentLinks(data);
  return links ? { type: 'deployment', data, links } : { type: 'deployment', data };
}

export async function resolve(address, _options, ctx) {
  const { type, id } = parseAddress(address);
  if (type === 'api') return resolveApi(id, ctx);
  if (type === 'schema') return resolveSchema(id, ctx);
  return resolveDeployment(id, ctx);
}

function asCollection(data) {
  if (Array.isArray(data)) return data;
  if (data && typeof data === 'object') {
    for (const key of ['projects', 'items', 'data']) {
      if (Array.isArray(data[key])) return data[key];
    }
  }
  throw new Error('上游项目列表格式无法识别');
}

function projectId(project) {
  const value = project?.id ?? project?.project_id;
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  return String(value);
}

function projectText(project, id) {
  const name = project?.name ?? project?.project_name ?? id;
  const description = project?.description ?? project?.summary ?? '';
  const kind = project?.project_type ?? project?.type ?? project?.backend_type ?? '';
  return [name, `ID: ${id}`, kind, description]
    .filter((part) => part !== undefined && part !== null && String(part).trim() !== '')
    .join(' | ');
}

function oneLine(text) {
  return String(text).replace(/\s+/g, ' ').trim().slice(0, 1200);
}

function matchesQuery(text, tokens) {
  if (tokens.length === 0) return true;
  const lower = text.toLowerCase();
  return tokens.every((token) => lower.includes(token));
}

function buildResults(rows, query, limit) {
  const tokens = String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const results = [];
  for (const project of rows) {
    const id = projectId(project);
    if (!id) continue;
    const text = projectText(project, id);
    if (!matchesQuery(text, tokens)) continue;
    results.push({ ref: `${ADAPTER}@api=${id}`, text: oneLine(text) });
    if (results.length >= limit) break;
  }
  return results;
}

export const engine = {
  id: ENGINE_ID,
  group: 'gateway.search',
  name: ENGINE_NAME,
  displayName: 'RationalBloks 项目',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['task management', 'graph', 'orders']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const rows = asCollection(await callUpstream(ctx, 'list_projects', {}));
        const limit = Math.max(1, Number(options?.recallLimit) || 20);
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: buildResults(rows, query, limit)
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message ?? '检索失败' }
        };
      }
    }
  }
};
