const ADAPTER_ID = 'meetful-ai-video-meetings-per-speake-1f89d98b';

const ARRAY_KEYS = [
  'results', 'matches', 'meetings', 'transcripts', 'tasks',
  'items', 'hits', 'data'
];

const MEETING_KEYS = [
  'meeting', 'meeting_id', 'meetingId', 'meeting_link', 'meetingLink',
  'meeting_url', 'meetingUrl', 'room', 'room_id', 'roomId',
  'call', 'call_id', 'callId', 'link', 'url'
];

const TASK_KEYS = [
  'task', 'task_id', 'taskId', 'id', 'ref', 'link', 'url'
];

const TEXT_KEYS = [
  'title', 'meeting_title', 'subject', 'name', 'snippet', 'summary',
  'text', 'transcript', 'description', 'request', 'ask', 'status',
  'owner', 'asked_by', 'speaker', 'timestamp', 'at', 'line'
];

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function invalidRef(message = '地址格式无效') {
  return fail('OBJECT_INVALID_REF', message);
}

function classify(message) {
  const text = String(message || '').toLowerCase();
  if (/auth|unauthor|token|sign.?in|login|credential|forbidden|401|登录|认证|授权|令牌|凭据/.test(text)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/not.?found|no such|missing|404|不存在|未找到|找不到/.test(text)) {
    return 'OBJECT_NOT_FOUND';
  }
  return 'UPSTREAM_ERROR';
}

function upstreamMessage(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  const text = blocks
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join(' ')
    .trim();
  return text || '上游工具返回错误';
}

function parsePayload(result) {
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const blocks = Array.isArray(result.content) ? result.content : [];
  const block = blocks.find((part) => part && part.type === 'text' && typeof part.text === 'string');
  if (!block || !block.text.trim()) {
    throw fail('UPSTREAM_INVALID_RESPONSE', '上游没有返回可解析内容');
  }
  const text = block.text.trim();
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function callTool(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    if (error && error.code) throw error;
    const message = error instanceof Error ? error.message : String(error);
    throw fail(classify(message), message || '上游调用失败');
  }
  if (!result || result.isError) {
    const message = upstreamMessage(result);
    throw fail(classify(message), message);
  }
  return parsePayload(result);
}

function makeRef(type, value) {
  return `${ADAPTER_ID}@${type}=${encodeURIComponent(value)}`;
}

function parseAddress(address) {
  if (typeof address !== 'string') throw invalidRef();
  const separator = address.indexOf('=');
  if (separator <= 0) throw invalidRef();
  const type = address.slice(0, separator);
  const raw = address.slice(separator + 1);
  let value;
  try {
    value = decodeURIComponent(raw);
  } catch {
    throw invalidRef('地址编码无效');
  }
  if (!value) throw invalidRef('地址缺少对象标识');
  return { type, value };
}

function oneLine(value, max = 300) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function firstString(value, keys) {
  if (!value || typeof value !== 'object') return '';
  for (const key of keys) {
    const item = value[key];
    if (typeof item === 'string' && item.trim()) return item.trim();
    if (typeof item === 'number') return String(item);
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      const nested = firstString(item, ['id', 'ref', 'link', 'url', 'href', 'meeting', 'task']);
      if (nested) return nested;
    }
  }
  return '';
}

function extractMeetingToken(value) {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (!value || typeof value !== 'object') return '';
  const direct = firstString(value, MEETING_KEYS);
  if (direct) return direct;
  return firstString(value, ['id']);
}

function extractTaskToken(value) {
  if (typeof value === 'string' && value.trim()) return value.trim();
  return firstString(value, TASK_KEYS);
}

function describe(value, fallback) {
  if (typeof value === 'string') return oneLine(value) || fallback;
  if (!value || typeof value !== 'object') return fallback;
  const parts = [];
  for (const key of TEXT_KEYS) {
    const item = value[key];
    if ((typeof item === 'string' || typeof item === 'number') && String(item).trim()) {
      parts.push(oneLine(item, 160));
    }
  }
  const unique = [...new Set(parts.filter(Boolean))];
  if (unique.length) return oneLine(unique.join(' · '), 500);
  try {
    return oneLine(JSON.stringify(value), 300) || fallback;
  } catch {
    return fallback;
  }
}

function pickArray(value, depth = 0) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object' || depth > 2) return null;
  for (const key of ARRAY_KEYS) {
    if (Array.isArray(value[key])) return value[key];
  }
  for (const key of ['data', 'result']) {
    const nested = pickArray(value[key], depth + 1);
    if (nested) return nested;
  }
  return null;
}

function ensureObject(data) {
  if (data === null || data === undefined) {
    throw fail('OBJECT_NOT_FOUND', '上游未返回该对象');
  }
  if (typeof data === 'object' && !Array.isArray(data)) return data;
  if (Array.isArray(data)) return { items: data };
  if (typeof data === 'string' && data.trim()) return { text: data };
  if (typeof data === 'number' || typeof data === 'boolean') return { value: data };
  throw fail('OBJECT_NOT_FOUND', '上游未返回有效对象内容');
}

async function readTranscript(meeting, ctx) {
  const data = ensureObject(await callTool(ctx, 'get_transcript', { meeting }));
  return {
    type: 'transcript',
    data,
    links: {
      note: {
        ref: makeRef('note', meeting),
        text: '同一会议的笔记与摘要'
      }
    }
  };
}

async function readNote(meeting, ctx) {
  const data = ensureObject(await callTool(ctx, 'get_notes', { meeting }));
  return {
    type: 'note',
    data,
    links: {
      transcript: {
        ref: makeRef('transcript', meeting),
        text: '同一会议的逐发言人转录'
      }
    }
  };
}

async function readTask(task, ctx) {
  const data = ensureObject(await callTool(ctx, 'get_task', { task }));
  return { type: 'task', data };
}

function toTaskRecord(item) {
  const token = extractTaskToken(item);
  if (!token) return null;
  return {
    ref: makeRef('task', token),
    text: describe(item, 'Meetful 任务')
  };
}

async function readTasks(ctx) {
  const payload = await callTool(ctx, 'my_tasks', { all: true });
  const rows = pickArray(payload);
  if (!rows) {
    throw fail('UPSTREAM_INVALID_RESPONSE', '无法识别上游任务列表');
  }
  const items = rows.map(toTaskRecord).filter(Boolean);
  return { type: 'collection', data: { items } };
}

export async function resolve(address, _options, ctx) {
  const { type, value } = parseAddress(address);
  if (type === 'transcript') return readTranscript(value, ctx);
  if (type === 'note') return readNote(value, ctx);
  if (type === 'task') return readTask(value, ctx);
  if (type === 'collection') {
    if (value !== 'tasks') throw invalidRef('未知集合');
    return readTasks(ctx);
  }
  throw invalidRef('未知对象类型');
}

function clampLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 10;
  return Math.min(50, Math.max(1, Math.trunc(number)));
}

async function search(query, options, ctx) {
  const started = Date.now();
  try {
    const keyword = oneLine(query, 500);
    if (!keyword) throw fail('INVALID_QUERY', '查询不能为空');
    const limit = clampLimit(options?.recallLimit);
    const payload = await callTool(ctx, 'search_meetings', { query: keyword, limit });
    const rows = pickArray(payload);
    if (!rows) {
      throw fail('UPSTREAM_INVALID_RESPONSE', '无法识别上游搜索候选数组');
    }
    const results = [];
    for (const row of rows) {
      const token = extractMeetingToken(row);
      if (!token) continue;
      results.push({
        ref: makeRef('transcript', token),
        text: describe(row, 'Meetful 会议匹配')
      });
      if (results.length >= limit) break;
    }
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: message || '搜索失败' }
    };
  }
}

export const engine = {
  id: 'gateway.search:meetful',
  group: 'gateway.search',
  name: 'meetful',
  displayName: 'Meetful 会议转录检索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['roadmap', 'budget review', 'customer interview']
    }
  ],
  runtime: { kind: 'search', search }
};
