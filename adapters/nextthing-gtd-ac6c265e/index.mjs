const ADAPTER_ID = 'nextthing-gtd-ac6c265e';
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;

function codedError(message, code) {
  return Object.assign(new Error(message), { code });
}

function isAuthMessage(message) {
  return /auth|unauthor|forbidden|sign[\s-]?in|login|oauth|token/i.test(message);
}

function messageOf(value) {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') return '';
  if (typeof value.message === 'string') return value.message;
  if (value.content && Array.isArray(value.content)) {
    return value.content
      .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
      .map((part) => part.text)
      .join(' ');
  }
  return '';
}

function upstreamFailure(result) {
  const message = messageOf(result) || messageOf(result?.error) || '上游任务服务返回错误';
  return codedError(message, isAuthMessage(message) ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR');
}

function decodeResult(result) {
  if (!result) throw new Error('上游没有返回结果');
  if (result.isError) throw upstreamFailure(result);
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = result.content?.find?.((part) => part?.type === 'text')?.text;
  if (typeof text !== 'string' || !text.trim()) throw new Error('上游响应为空');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游返回了非 JSON 文本');
  }
}

async function callUpstream(ctx, name, args) {
  let result;
  try {
    result = await ctx.mcp.call(name, args);
  } catch (error) {
    const message = messageOf(error) || '无法连接上游任务服务';
    throw codedError(message, isAuthMessage(message) ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR');
  }
  try {
    return decodeResult(result);
  } catch (error) {
    if (error?.code === 'OBJECT_AUTH_REQUIRED' || error?.code === 'UPSTREAM_ERROR') throw error;
    throw codedError(messageOf(error) || '上游响应解析失败', 'UPSTREAM_ERROR');
  }
}

function taskIdOf(item) {
  if (!item || typeof item !== 'object') return null;
  const id = item.id ?? item.task_id ?? item.taskId ?? item.uuid;
  if (typeof id === 'string' && id.trim()) return id.trim();
  if (typeof id === 'number' && Number.isFinite(id)) return String(id);
  return null;
}

function unwrap(raw, key) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  if (raw[key] && typeof raw[key] === 'object' && !Array.isArray(raw[key])) return raw[key];
  const data = raw.data;
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    if (data[key] && typeof data[key] === 'object' && !Array.isArray(data[key])) return data[key];
    return data;
  }
  return raw;
}

function itemsOf(raw) {
  if (Array.isArray(raw)) return raw;
  if (!raw || typeof raw !== 'object') return [];
  const candidates = [raw.tasks, raw.results, raw.items, raw.data?.tasks, raw.data?.results, raw.data?.items];
  return candidates.find(Array.isArray) || [];
}

function taskRef(id) {
  return `${ADAPTER_ID}@task=${encodeURIComponent(id)}`;
}

function singleLine(value, fallback) {
  const text = typeof value === 'string' ? value : '';
  const compact = text.replace(/\s+/g, ' ').trim();
  return compact ? compact.slice(0, 280) : fallback;
}

function taskText(task, id) {
  const title = task.title ?? task.name ?? task.summary ?? '';
  const notes = task.notes ?? task.description ?? '';
  const titleText = singleLine(title, `任务 ${id}`);
  const notesText = singleLine(notes, '');
  return notesText ? `${titleText} — ${notesText}` : titleText;
}

async function resolveTask(address, ctx) {
  let rawId;
  try {
    rawId = decodeURIComponent(address.slice('task='.length));
  } catch {
    throw codedError('任务 ID 编码无效', 'OBJECT_INVALID_REF');
  }
  if (!rawId || /[\s@]/.test(rawId)) throw codedError('任务 ID 无效', 'OBJECT_INVALID_REF');
  const raw = await callUpstream(ctx, 'nextthing_gtd_task_get', { task_id: rawId });
  const task = unwrap(raw, 'task');
  if (!task || typeof task !== 'object' || Array.isArray(task)) {
    throw codedError('未找到该任务', 'OBJECT_NOT_FOUND');
  }
  return { type: 'task', data: task };
}

async function resolveReview(ctx) {
  const raw = await callUpstream(ctx, 'nextthing_gtd_weekly_review', {});
  const review = unwrap(raw, 'review');
  if (!review || typeof review !== 'object') throw new Error('周回顾数据格式无效');
  return { type: 'review', data: review };
}

export async function resolve(address, { signal, version }, ctx) {
  const value = String(address ?? '');
  if (value === 'review=current') return resolveReview(ctx);
  if (value.startsWith('task=')) return resolveTask(value, ctx);
  throw codedError('未知的 NextThing GTD 地址', 'OBJECT_INVALID_REF');
}

function searchError(started, error) {
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: { kind: 'api', message: messageOf(error) || 'NextThing 任务搜索失败' }
  };
}

function searchResults(raw, limit) {
  const seen = new Set();
  const results = [];
  for (const item of itemsOf(raw)) {
    const id = taskIdOf(item);
    if (!id) continue;
    const ref = taskRef(id);
    if (seen.has(ref)) continue;
    seen.add(ref);
    results.push({ ref, text: taskText(item, id) });
    if (results.length >= limit) break;
  }
  return results;
}

export const engine = {
  id: 'gateway.search:nextthing-gtd-ac6c265e',
  group: 'gateway.search',
  name: 'nextthing-gtd-ac6c265e',
  displayName: 'NextThing GTD 任务搜索',
  capabilities: () => [
    { category: 'general', requiresQuery: true, examples: ['call dentist', 'prepare weekly review'] }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const text = String(query ?? '').trim();
      if (!text) return searchError(started, new Error('搜索关键词不能为空'));
      const requested = Number(options?.recallLimit);
      const limit = Number.isFinite(requested) && requested > 0
        ? Math.min(Math.floor(requested), MAX_LIMIT)
        : DEFAULT_LIMIT;
      try {
        const raw = await callUpstream(ctx, 'nextthing_gtd_task_search', { query: text });
        return { ok: true, latencyMs: Date.now() - started, results: searchResults(raw, limit) };
      } catch (error) {
        return searchError(started, error);
      }
    }
  }
};
