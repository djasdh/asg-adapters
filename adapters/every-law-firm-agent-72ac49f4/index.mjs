const ADAPTER_ID = 'every-law-firm-agent-72ac49f4';
const SEARCH_SOURCE = 'every_law_firm_agent_72ac49f4_search_tasks';
const TASK_SOURCE = 'every_law_firm_agent_72ac49f4_get_task';
const SLUG_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 200;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function compact(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function resultText(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  for (const part of parts) {
    if (typeof part?.text === 'string' && part.text.trim()) return part.text.trim();
  }
  return '';
}

function toolError(result) {
  const message = compact(resultText(result) || '上游工具调用失败').slice(0, 300);
  const code = /not\s*found|no such|unknown task/i.test(message)
    ? 'OBJECT_NOT_FOUND'
    : 'UPSTREAM_ERROR';
  return fail(message, code);
}

function readPayload(result) {
  if (!result || result.isError) throw toolError(result);
  if (result.structuredContent != null) return result.structuredContent;
  const text = resultText(result);
  if (!text) throw fail('上游未返回内容', 'UPSTREAM_INVALID');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游返回的内容不是 JSON', 'UPSTREAM_INVALID');
  }
}

function taskSlug(value) {
  if (!isObject(value)) return null;
  for (const key of ['slug', 'task_slug', 'taskSlug']) {
    const raw = value[key];
    if (typeof raw === 'string' && SLUG_PATTERN.test(raw.trim())) return raw.trim();
  }
  return null;
}

function extractTask(payload) {
  if (!isObject(payload)) throw fail('上游响应中没有可识别的任务', 'UPSTREAM_INVALID');
  if (taskSlug(payload)) return payload;
  for (const key of ['task', 'item', 'result', 'data']) {
    const value = payload[key];
    if (taskSlug(value)) return value;
  }
  throw fail('上游响应中没有可识别的任务', 'UPSTREAM_INVALID');
}

function taskArray(payload) {
  if (Array.isArray(payload)) return payload;
  if (!isObject(payload)) return [];
  const candidates = [
    payload.tasks,
    payload.results,
    payload.items,
    payload.data,
    payload.data?.tasks,
    payload.data?.results,
    payload.data?.items,
    payload.results?.tasks,
  ];
  return candidates.find(Array.isArray) ?? [];
}

function firstText(object, keys) {
  if (!isObject(object)) return '';
  for (const key of keys) {
    const value = object[key];
    if (typeof value === 'string' && value.trim()) return value;
  }
  return '';
}

function taskText(task, slug) {
  const title = compact(firstText(task, ['title', 'name', 'headline']) || slug);
  const parts = [title];
  const risk = compact(firstText(task, ['risk_level', 'risk', 'riskLabel']));
  if (risk) parts.push(`风险:${risk}`);
  const review = compact(
    firstText(task, ['human_review_checkpoint', 'humanReviewCheckpoint', 'review_checkpoint']),
  );
  if (review) parts.push(`人工复核:${review}`);
  const summary = compact(firstText(task, ['summary', 'description', 'prompt']));
  if (summary) parts.push(summary);
  return parts.join(' | ').slice(0, 800);
}

function withMeta(payload, task) {
  const data = { ...task };
  if (!isObject(payload)) return data;
  for (const key of ['license', 'attribution', 'disclaimer']) {
    if (typeof payload[key] === 'string' && data[key] == null) data[key] = payload[key];
  }
  return data;
}

function clampLimit(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return DEFAULT_LIMIT;
  return Math.min(MAX_LIMIT, Math.max(1, Math.floor(numeric)));
}

function buildResults(tasks) {
  const results = [];
  for (const task of tasks) {
    const slug = taskSlug(task);
    if (!slug) continue;
    results.push({
      ref: `${ADAPTER_ID}@task=${slug}`,
      text: taskText(task, slug),
    });
  }
  return results;
}

function searchError(error) {
  const message = compact(error?.message ?? error ?? '搜索失败') || '搜索失败';
  return { kind: 'api', message: message.slice(0, 300) };
}

export async function resolve(address, _options, ctx) {
  const match = /^task=([A-Za-z0-9][A-Za-z0-9_-]*)$/.exec(String(address ?? ''));
  if (!match) throw fail('地址应为 task=<任务 slug>', 'OBJECT_INVALID_REF');
  const slug = match[1];
  const result = await ctx.mcp.call(TASK_SOURCE, { slug });
  const payload = readPayload(result);
  const task = extractTask(payload);
  if (taskSlug(task).toLowerCase() !== slug.toLowerCase()) {
    throw fail('上游返回了与请求不一致的任务', 'UPSTREAM_INVALID');
  }
  return { type: 'task', data: withMeta(payload, task) };
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'Every Law Firm Agent 任务检索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['intake call', 'billing', 'conflict check'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        if (options?.signal?.aborted) throw fail('搜索已取消');
        const result = await ctx.mcp.call(SEARCH_SOURCE, {
          query: String(query ?? '').trim(),
          limit: clampLimit(options?.recallLimit),
        });
        const payload = readPayload(result);
        const results = buildResults(taskArray(payload));
        if (options?.signal?.aborted) throw fail('搜索已取消');
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: searchError(error),
        };
      }
    },
  },
};
