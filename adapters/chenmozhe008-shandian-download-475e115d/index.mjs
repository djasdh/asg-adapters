const ADAPTER = 'chenmozhe008-shandian-download-475e115d';
const TOOL = 'list_downloads';
const ADDRESS_RE = /^downloads=(.+)$/;
const ID_PREFIX = 'id:';
const ENGINE_GROUP = 'gateway.search';

function coded(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function invalidRef(message = '未知下载任务地址') {
  return coded(message, 'OBJECT_INVALID_REF');
}

function textOf(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function authLike(message) {
  return /请先打开|打开应用|连不上|拒绝了连接|token|auth|认证/i.test(message);
}

function parseCallResult(result) {
  if (!result) throw coded('上游未返回结果', 'UPSTREAM_INVALID_RESPONSE');
  if (result.isError) {
    const text = textOf(result) || '上游工具调用失败';
    throw coded(text, authLike(text) ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR');
  }
  let payload = result.structuredContent;
  if (payload == null) {
    const text = textOf(result);
    if (!text) throw coded('上游未返回任务数据', 'UPSTREAM_INVALID_RESPONSE');
    try {
      payload = JSON.parse(text);
    } catch {
      throw coded('上游任务数据不是有效 JSON', 'UPSTREAM_INVALID_RESPONSE');
    }
  }
  if (!payload || !Array.isArray(payload.tasks)) {
    throw coded('上游响应缺少 tasks 数组', 'UPSTREAM_INVALID_RESPONSE');
  }
  return payload;
}

async function fetchTasks(ctx) {
  let result;
  try {
    result = await ctx.mcp.call(TOOL, { include_done: true, target: 'local' });
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    throw coded(message, authLike(message) ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR');
  }
  const payload = parseCallResult(result);
  return {
    target: typeof payload.target === 'string' && payload.target ? payload.target : 'local',
    tasks: payload.tasks
  };
}

function str(value, fallback = '') {
  return typeof value === 'string' ? value : fallback;
}

function num(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function singleLine(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

function refFor(id) {
  return `${ADAPTER}@downloads=${ID_PREFIX}${encodeURIComponent(id)}`;
}

function normalizeTask(raw, fallbackTarget) {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id) {
    throw coded('上游任务记录缺少 id', 'UPSTREAM_INVALID_RESPONSE');
  }
  const task = {
    id: raw.id,
    name: str(raw.name) || '未命名任务',
    status: str(raw.status),
    target: str(raw.target, fallbackTarget) || fallbackTarget,
    downloaded_bytes: num(raw.downloaded_bytes),
    total_bytes: num(raw.total_bytes),
    speed_bytes_per_second: num(raw.speed_bytes_per_second)
  };
  task.ref = refFor(task.id);
  task.text = singleLine(
    `[${task.status || '未知状态'}] ${task.name} · ${task.id} · ${task.downloaded_bytes}/${task.total_bytes} B`
  );
  return task;
}

function parseAddress(address) {
  const match = ADDRESS_RE.exec(String(address || ''));
  if (!match) throw invalidRef();
  const body = match[1];
  if (body === 'all') return { mode: 'all' };
  if (!body.startsWith(ID_PREFIX)) throw invalidRef();
  let id;
  try {
    id = decodeURIComponent(body.slice(ID_PREFIX.length));
  } catch {
    throw invalidRef('任务 ID 编码无效');
  }
  if (!id) throw invalidRef('任务 ID 不能为空');
  return { mode: 'id', id };
}

export async function resolve(address, _options, ctx) {
  const parsed = parseAddress(address);
  const { target, tasks } = await fetchTasks(ctx);
  const items = tasks.map((raw) => normalizeTask(raw, target));
  const selected = parsed.mode === 'all' ? items : items.filter((item) => item.id === parsed.id);
  if (parsed.mode === 'id' && selected.length === 0) {
    throw coded(`找不到下载任务：${parsed.id}`, 'OBJECT_NOT_FOUND');
  }
  return {
    type: 'downloads',
    data: {
      target,
      count: selected.length,
      items: selected
    }
  };
}

function recallLimit(options) {
  const value = Number(options && options.recallLimit);
  return Number.isFinite(value) && value > 0 ? Math.min(Math.floor(value), 100) : 20;
}

function matches(item, needle) {
  const haystack = `${item.id}\n${item.name}\n${item.status}\n${item.target}`.toLowerCase();
  return haystack.includes(needle);
}

export const engine = {
  id: `${ENGINE_GROUP}:${ADAPTER}`,
  group: ENGINE_GROUP,
  name: ADAPTER,
  displayName: '闪电全能下载任务',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['mp4', 'mkv', 'pdf']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const needle = singleLine(query).toLowerCase();
        if (!needle) {
          return { ok: true, latencyMs: Date.now() - started, results: [] };
        }
        const { target, tasks } = await fetchTasks(ctx);
        const limit = recallLimit(options);
        const results = [];
        for (const raw of tasks) {
          const item = normalizeTask(raw, target);
          if (!matches(item, needle)) continue;
          results.push({ ref: item.ref, text: item.text });
          if (results.length >= limit) break;
        }
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: 'api',
            message: error && error.message ? error.message : String(error)
          }
        };
      }
    }
  }
};
