const PREFIX = 'sunoboard-4c265087';
const SEARCH_ID = 'gateway.search:sunoboard-4c265087';
const PAGE_SIZE = 20;

const ID_KEYS = ['taskId', 'task_id', 'id', 'trackId', 'track_id'];
const LIST_KEYS = ['items', 'tracks', 'results', 'data', 'list', 'songs', 'records'];
const TITLE_KEYS = ['title', 'name', 'prompt', 'description', 'style'];

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function oneLine(value, max = 500) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function responseText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function decodePayload(result) {
  if (result?.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = responseText(result);
  if (!text) throw fail('上游未返回数据', 'OBJECT_INVALID_RESPONSE');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function upstreamError(result, missingCode) {
  const message = oneLine(responseText(result) || '上游工具返回错误', 1000);
  if (/unauthori[sz]ed|forbidden|invalid.{0,20}key|api.?key|authentication|401|403/i.test(message)) {
    return fail(message, 'OBJECT_AUTH_REQUIRED');
  }
  return fail(message, missingCode);
}

async function callJson(ctx, tool, args, missingCode = 'OBJECT_UPSTREAM_ERROR') {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    throw fail(oneLine(error?.message || '无法调用上游', 1000), 'OBJECT_UPSTREAM_ERROR');
  }
  if (result?.isError) throw upstreamError(result, missingCode);
  return decodePayload(result);
}

function idOf(item) {
  if (!item || typeof item !== 'object') return null;
  for (const key of ID_KEYS) {
    const value = item[key];
    if ((typeof value === 'string' && value.trim()) || typeof value === 'number') {
      return String(value).trim();
    }
  }
  return null;
}

function titleOf(item) {
  if (!item || typeof item !== 'object') return '';
  for (const key of TITLE_KEYS) {
    const value = item[key];
    if (typeof value === 'string' && value.trim()) return oneLine(value);
  }
  return '';
}

function extractList(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return null;
  for (const key of LIST_KEYS) {
    const value = payload[key];
    if (Array.isArray(value)) return value;
    if (value && typeof value === 'object') {
      for (const inner of LIST_KEYS) {
        if (Array.isArray(value[inner])) return value[inner];
      }
    }
  }
  return null;
}

function refForTrack(taskId) {
  return `${PREFIX}@track=${encodeURIComponent(taskId)}`;
}

function trackItems(payload) {
  const rows = extractList(payload);
  if (!rows) return null;
  return rows
    .map((item) => {
      const id = idOf(item);
      if (!id) return null;
      const status = typeof item?.status === 'string' ? oneLine(item.status, 80) : '';
      const label = [titleOf(item) || id, status].filter(Boolean).join(' · ');
      return { ref: refForTrack(id), text: oneLine(label) };
    })
    .filter(Boolean);
}

function parseAddress(address) {
  const match = /^(track|recent)=([^=\s]{1,1024})$/.exec(address);
  if (!match) throw fail('未知地址', 'OBJECT_INVALID_REF');
  if (match[1] === 'recent') {
    const page = Number(match[2]);
    if (!Number.isInteger(page) || page < 1 || page > 100000) {
      throw fail('页码必须是正整数', 'OBJECT_INVALID_REF');
    }
    return { kind: 'recent', page };
  }
  let taskId;
  try {
    taskId = decodeURIComponent(match[2]);
  } catch {
    throw fail('任务 ID 编码无效', 'OBJECT_INVALID_REF');
  }
  if (!taskId.trim()) throw fail('任务 ID 不能为空', 'OBJECT_INVALID_REF');
  return { kind: 'track', taskId };
}

function normalizeTrack(payload, taskId) {
  if (Array.isArray(payload)) return { taskId, tracks: payload };
  if (!payload || typeof payload !== 'object') return { taskId, value: payload };
  const data = { ...payload };
  if (data.taskId === undefined) {
    data.taskId = payload.task_id ?? taskId;
  }
  return data;
}

function totalFrom(payload, keys) {
  if (!payload || typeof payload !== 'object') return null;
  for (const key of keys) {
    const value = Number(payload[key]);
    if (Number.isFinite(value)) return value;
  }
  return null;
}

function hasNextPage(payload, page, count) {
  for (const key of ['hasMore', 'has_more']) {
    if (typeof payload?.[key] === 'boolean') return payload[key];
  }
  const total = totalFrom(payload, ['total', 'totalCount', 'total_count']);
  if (total !== null) return page * PAGE_SIZE < total;
  const pages = totalFrom(payload, ['totalPages', 'total_pages', 'pages']);
  if (pages !== null) return page < pages;
  return count === PAGE_SIZE;
}

function recentLinks(payload, page, count) {
  const links = {};
  if (page > 1) links.prev = { ref: `${PREFIX}@recent=${page - 1}`, text: '上一页' };
  if (hasNextPage(payload, page, count)) {
    links.next = { ref: `${PREFIX}@recent=${page + 1}`, text: '下一页' };
  }
  return links;
}

export async function resolve(address, _options, ctx) {
  const target = parseAddress(address);
  if (target.kind === 'track') {
    const payload = await callJson(ctx, 'get_music_status', { taskId: target.taskId }, 'OBJECT_NOT_FOUND');
    return { type: 'track', data: normalizeTrack(payload, target.taskId) };
  }
  const payload = await callJson(ctx, 'list_recent_music', { page: target.page, limit: PAGE_SIZE });
  const items = trackItems(payload);
  if (items === null) throw fail('最近曲目响应格式无法识别', 'OBJECT_INVALID_RESPONSE');
  return {
    type: 'recent',
    data: { items, page: target.page, limit: PAGE_SIZE },
    links: recentLinks(payload, target.page, items.length)
  };
}

export const engine = {
  id: SEARCH_ID,
  group: 'gateway.search',
  name: 'sunoboard',
  displayName: 'SunoBoard 公共曲库',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['lofi hip hop for studying', 'dark ambient viking instrumental']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        if (options?.signal?.aborted) throw new Error('搜索已取消');
        const keyword = typeof query === 'string' ? query.trim() : '';
        if (!keyword) throw new Error('查询词不能为空');
        const payload = await callJson(ctx, 'search_library', { query: keyword });
        const items = trackItems(payload);
        if (items === null) throw new Error('公共曲库响应格式无法识别');
        return { ok: true, latencyMs: Date.now() - started, results: items };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: oneLine(error?.message || '搜索失败', 1000) }
        };
      }
    }
  }
};
