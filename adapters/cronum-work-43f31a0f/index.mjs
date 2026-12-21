const ADAPTER_ID = 'cronum-work-43f31a0f';
const REF = /^(task|project|note)=(.+)$/;

const LABELS = { task: '任务', project: '项目', note: '笔记' };

const READ = {
  task: { source: 'cronum_work_tasks_get_task', param: 'task_id' },
  project: { source: 'cronum_work_projects_get_project', param: 'project_id' },
  note: { source: 'cronum_work_notes_get_note', param: 'note_id' }
};

const SEARCH = {
  task: { source: 'cronum_work_tasks_search_tasks', keys: ['tasks'] },
  note: { source: 'cronum_work_notes_search_notes', keys: ['notes'] }
};

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function upstreamError(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join(' ')
    .trim();
  const message = text || '上游 MCP 调用失败';
  if (/401|403|unauthor|authentication|auth required|invalid token|expired/i.test(message)) {
    return fail(message, 'OBJECT_AUTH_REQUIRED');
  }
  if (/404|not found|no such|does not exist/i.test(message)) {
    return fail(message, 'OBJECT_NOT_FOUND');
  }
  return fail(message, 'OBJECT_UPSTREAM');
}

function parsePayload(result) {
  if (result?.isError) throw upstreamError(result);
  if (result?.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
  if (!text) throw fail('上游未返回可解析的数据', 'OBJECT_UPSTREAM');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游返回的文本不是 JSON，无法定位业务对象', 'OBJECT_UPSTREAM');
  }
}

function extractArray(data, keys) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return [];
  const names = [...keys, 'items', 'results'];
  for (const key of names) {
    if (Array.isArray(data[key])) return data[key];
  }
  const nested = data.data;
  if (Array.isArray(nested)) return nested;
  if (nested && typeof nested === 'object') {
    for (const key of names) {
      if (Array.isArray(nested[key])) return nested[key];
    }
  }
  return [];
}

function idOf(item, type) {
  if (!item || typeof item !== 'object') return null;
  const raw = item.id ?? item[`${type}_id`];
  if (raw === null || raw === undefined || raw === '') return null;
  return String(raw);
}

function coerceId(id) {
  if (!/^\d+$/.test(id)) return id;
  const value = Number(id);
  return Number.isSafeInteger(value) ? value : id;
}

function textOf(type, item) {
  const title = [item.title, item.name, item.subject, item.summary]
    .find((value) => typeof value === 'string' && value.trim());
  const body = [item.description, item.content, item.notes, item.preview]
    .find((value) => typeof value === 'string' && value.trim());
  const fallback = JSON.stringify(item);
  const merged = [title, body].filter(Boolean).join(' — ') || fallback || '';
  const oneLine = merged.replace(/\s+/g, ' ').trim();
  return `${LABELS[type]}：${oneLine}`.slice(0, 400);
}

function refFor(type, id) {
  return `${ADAPTER_ID}@${type}=${encodeURIComponent(id)}`;
}

function hitOf(type, item) {
  const id = idOf(item, type);
  if (!id) return null;
  return { ref: refFor(type, id), text: textOf(type, item) };
}

async function searchWithTool(ctx, type, query) {
  const spec = SEARCH[type];
  const data = parsePayload(await ctx.mcp.call(spec.source, { query }));
  return extractArray(data, spec.keys).map((item) => hitOf(type, item)).filter(Boolean);
}

function projectMatches(item, query) {
  const fields = [item?.name, item?.title, item?.description, item?.notes]
    .filter((value) => typeof value === 'string');
  return fields.some((value) => value.toLowerCase().includes(query));
}

async function searchProjects(ctx, query) {
  const data = parsePayload(await ctx.mcp.call('cronum_work_projects_list_projects', {}));
  return extractArray(data, ['projects'])
    .filter((item) => projectMatches(item, query))
    .map((item) => hitOf('project', item))
    .filter(Boolean);
}

function linksFor(type, data) {
  const object = data && typeof data === 'object' ? (data[type] ?? data) : null;
  const links = {};
  if (type !== 'project' && object?.project_id !== undefined && object?.project_id !== null && object?.project_id !== '') {
    links.project = { ref: refFor('project', String(object.project_id)) };
  }
  return Object.keys(links).length ? links : undefined;
}

export async function resolve(address, { signal, version }, ctx) {
  void signal;
  void version;
  const match = REF.exec(address);
  if (!match) throw fail('未知地址，格式应为 task=<id>、project=<id> 或 note=<id>', 'OBJECT_INVALID_REF');
  const type = match[1];
  let id;
  try {
    id = decodeURIComponent(match[2]);
  } catch {
    throw fail('对象地址中的 ID 编码无效', 'OBJECT_INVALID_REF');
  }
  if (!id) throw fail('对象地址缺少 ID', 'OBJECT_INVALID_REF');

  const spec = READ[type];
  const result = await ctx.mcp.call(spec.source, { [spec.param]: coerceId(id) });
  const data = parsePayload(result);
  if (!data || typeof data !== 'object') throw fail('上游返回的对象格式无效', 'OBJECT_UPSTREAM');

  const links = linksFor(type, data);
  return links ? { type, data, links } : { type, data };
}

export const engine = {
  id: 'gateway.search:cronum-work-43f31a0f',
  group: 'gateway.search',
  name: 'cronum-work-43f31a0f',
  displayName: 'Cronum Work',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['项目 路线图', '会议纪要', '待办事项']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const q = String(query ?? '').trim();
      if (!q) {
        return { ok: false, latencyMs: 0, error: { kind: 'api', message: '查询不能为空' } };
      }
      try {
        const limit = Math.max(1, Math.min(100, Number(options?.recallLimit) || 20));
        const settled = await Promise.allSettled([
          searchWithTool(ctx, 'task', q),
          searchWithTool(ctx, 'note', q),
          searchProjects(ctx, q.toLowerCase())
        ]);
        const hits = settled.flatMap((entry) => entry.status === 'fulfilled' ? entry.value : []);
        if (!hits.length && settled.every((entry) => entry.status === 'rejected')) {
          throw settled[0].reason;
        }
        return { ok: true, latencyMs: Date.now() - started, results: hits.slice(0, limit) };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || '搜索失败' }
        };
      }
    }
  }
};
