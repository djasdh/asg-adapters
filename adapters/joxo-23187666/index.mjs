const ADAPTER = 'joxo-23187666';
const PROJECT_REF = `${ADAPTER}@project=current`;
const TASKS_REF = `${ADAPTER}@tasks`;

function fail(message, code, cause) {
  const error = new Error(message);
  error.code = code;
  if (cause !== undefined) error.cause = cause;
  return error;
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function textOf(result) {
  const content = result?.content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n');
}

function looksLikeAuthFailure(message) {
  return /unauthor|not authenticated|authentication|authorization|oauth|sign[ -]?in|log[ -]?in|forbidden|401|403|not connected|not paired|connect(ed)? to joxo|access denied/i.test(message);
}

function upstreamFailure(result) {
  const message = oneLine(textOf(result)) || 'Joxo 上游调用失败';
  const code = looksLikeAuthFailure(message) ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR';
  return fail(message.slice(0, 500), code);
}

function decodeResult(result) {
  if (result?.isError) throw upstreamFailure(result);
  if (result?.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = textOf(result);
  if (!text.trim()) throw fail('Joxo 上游未返回数据', 'UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('Joxo 上游返回的内容不是 JSON', 'UPSTREAM_ERROR');
  }
}

async function callJson(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    if (error?.code === 'OBJECT_AUTH_REQUIRED') throw error;
    const message = oneLine(error?.message) || 'Joxo 上游调用失败';
    const code = looksLikeAuthFailure(message) ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR';
    throw fail(message.slice(0, 500), code, error);
  }
  return decodeResult(result);
}

function extractRows(payload) {
  if (Array.isArray(payload)) return payload.filter(isRecord);
  if (!isRecord(payload)) throw fail('无法识别 Joxo 任务列表', 'UPSTREAM_ERROR');
  for (const key of ['tasks', 'items']) {
    if (Array.isArray(payload[key])) return payload[key].filter(isRecord);
  }
  throw fail('无法识别 Joxo 任务列表', 'UPSTREAM_ERROR');
}

function readTasks(payload) {
  const rows = extractRows(payload);
  const tasks = rows.filter(row => typeof row.id === 'string' && row.id.trim() !== '');
  if (rows.length > 0 && tasks.length === 0) {
    throw fail('Joxo 任务记录缺少 id', 'UPSTREAM_ERROR');
  }
  return tasks;
}

async function listTasks(ctx) {
  const payload = await callJson(ctx, 'list_tasks', {});
  return readTasks(payload);
}

async function getProjectContext(ctx) {
  const payload = await callJson(ctx, 'get_context', {});
  if (!isRecord(payload)) throw fail('Joxo 项目上下文不是对象', 'UPSTREAM_ERROR');
  return payload;
}

function taskRef(id) {
  return `${ADAPTER}@task=${encodeURIComponent(id)}`;
}

function decodeTaskId(raw) {
  let id;
  try {
    id = decodeURIComponent(raw);
  } catch {
    throw fail('任务 ID 编码无效', 'OBJECT_INVALID_REF');
  }
  const value = oneLine(id);
  if (!value) throw fail('任务 ID 为空', 'OBJECT_INVALID_REF');
  return value;
}

function findTask(tasks, id) {
  const exact = tasks.find(task => task.id === id);
  if (exact) return exact;
  if (id.length < 8) throw fail('未找到指定任务', 'OBJECT_NOT_FOUND');
  const matches = tasks.filter(task => task.id.startsWith(id));
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) throw fail('任务 ID 前缀不唯一', 'OBJECT_INVALID_REF');
  throw fail('未找到指定任务', 'OBJECT_NOT_FOUND');
}

function taskItem(task) {
  const title = oneLine(task.title) || oneLine(task.id);
  return { ref: taskRef(task.id), text: title };
}

function taskSearchText(task) {
  return [task.id, task.title, task.description, task.details, task.status]
    .filter(value => typeof value === 'string')
    .join(' ')
    .toLowerCase();
}

function searchHit(task) {
  const title = oneLine(task.title) || oneLine(task.id);
  const status = oneLine(task.status);
  const suffix = status ? ` [${status}]` : '';
  return {
    ref: taskRef(task.id),
    text: oneLine(`${title}${suffix} ${task.id}`)
  };
}

function resultLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 10;
  return Math.min(50, Math.floor(number));
}

function searchFailure(error, started) {
  return {
    ok: false,
    latencyMs: Math.max(1, Date.now() - started),
    error: {
      kind: 'api',
      message: oneLine(error?.message).slice(0, 500) || 'Joxo 搜索失败'
    }
  };
}

export async function resolve(address, { signal }, ctx) {
  if (signal?.aborted) throw fail('读取已取消', 'OBJECT_CANCELLED');
  if (address === 'project=current') {
    const data = await getProjectContext(ctx);
    return {
      type: 'project',
      data,
      links: { tasks: { ref: TASKS_REF, text: '当前项目的任务集合' } }
    };
  }
  if (address === 'tasks') {
    const tasks = await listTasks(ctx);
    return { type: 'collection', data: { items: tasks.map(taskItem) } };
  }
  const taskMatch = /^task=(.+)$/.exec(address);
  if (!taskMatch) throw fail('未知地址', 'OBJECT_INVALID_REF');
  const id = decodeTaskId(taskMatch[1]);
  const task = findTask(await listTasks(ctx), id);
  return {
    type: 'task',
    data: task,
    links: { project: { ref: PROJECT_REF, text: '当前项目' } }
  };
}

export const engine = {
  id: 'gateway.search:joxo-23187666',
  group: 'gateway.search',
  name: 'joxo-23187666',
  displayName: 'Joxo 任务',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['deploy', 'review']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        if (options?.signal?.aborted) throw new Error('搜索已取消');
        const normalized = oneLine(query).toLowerCase();
        if (!normalized) return { ok: true, latencyMs: 1, results: [] };
        const words = normalized.split(' ').filter(Boolean);
        const tasks = await listTasks(ctx);
        const limit = resultLimit(options?.recallLimit);
        const results = tasks
          .filter(task => words.every(word => taskSearchText(task).includes(word)))
          .slice(0, limit)
          .map(searchHit);
        return { ok: true, latencyMs: Math.max(1, Date.now() - started), results };
      } catch (error) {
        return searchFailure(error, started);
      }
    }
  }
};
