const ADAPTER_ID = 'gmaps-lead-finder-267c001f';
const ENGINE_NAME = ADAPTER_ID;
const POLL_MS = 2000;
const JOB_TIMEOUT_MS = 600000;
const PAGE_SIZE = 25;
const TERMINAL = new Set(['completed', 'partial', 'failed']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const TOOLS = {
  map: {
    create: 'gmaps_create_job',
    input: 'keyword',
    job: 'gmaps_get_job',
    results: 'gmaps_get_results',
  },
  review: {
    create: 'gmaps_create_reviews_job',
    input: 'place',
    job: 'gmaps_get_reviews_job',
    results: 'gmaps_get_reviews_results',
  },
  image: {
    create: 'gmaps_create_photos_job',
    input: 'place',
    job: 'gmaps_get_photos_job',
    results: 'gmaps_get_photos_results',
  },
};

function codedError(message, code) {
  return Object.assign(new Error(message), { code });
}

function invalidRef(message) {
  return codedError(message, 'OBJECT_INVALID_REF');
}

function fullRef(local) {
  return `${ADAPTER_ID}@${local}`;
}

function abortedError() {
  return codedError('操作已取消', 'OBJECT_ABORTED');
}

function ensureNotAborted(signal) {
  if (signal?.aborted) throw abortedError();
}

function messageOf(error) {
  if (error && typeof error.message === 'string' && error.message) {
    return error.message.slice(0, 800);
  }
  return '未知错误';
}

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function textParts(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function failureFrom(result) {
  const raw = textParts(result).trim();
  let message = raw || '上游 MCP 工具返回错误';
  try {
    const parsed = JSON.parse(raw);
    const candidate = parsed && (parsed.message || parsed.error || parsed.statusMessage);
    if (typeof candidate === 'string' && candidate) message = candidate;
  } catch {
    // 非 JSON 文本直接作为错误信息
  }
  const code = /\b401\b|unauthor|authentication|api key/i.test(message)
    ? 'OBJECT_AUTH_REQUIRED'
    : (/\b404\b|not found/i.test(message) ? 'OBJECT_NOT_FOUND' : 'OBJECT_UPSTREAM_ERROR');
  return codedError(message.slice(0, 800), code);
}

function parseToolResult(result) {
  if (!result || typeof result !== 'object') {
    throw codedError('上游 MCP 未返回结果', 'OBJECT_UPSTREAM_ERROR');
  }
  if (result.isError) throw failureFrom(result);
  if (result.structuredContent != null) return result.structuredContent;
  const raw = textParts(result);
  if (!raw) throw codedError('上游 MCP 返回为空', 'OBJECT_UPSTREAM_ERROR');
  try {
    return JSON.parse(raw);
  } catch {
    throw codedError('上游 MCP 返回不是 JSON', 'OBJECT_UPSTREAM_ERROR');
  }
}

async function callTool(ctx, name, args) {
  const result = await ctx.mcp.call(name, args);
  return parseToolResult(result);
}

function nextCursorOf(value) {
  if (value === undefined || value === null || value === '') return null;
  return String(value);
}

function parsePage(raw) {
  if (!isPlainObject(raw)) throw codedError('上游结果格式异常', 'OBJECT_UPSTREAM_ERROR');
  if (raw.rows !== undefined && !Array.isArray(raw.rows)) {
    throw codedError('上游结果缺少 rows 数组', 'OBJECT_UPSTREAM_ERROR');
  }
  const rows = raw.rows || [];
  if (!rows.every(isPlainObject)) {
    throw codedError('上游结果行格式异常', 'OBJECT_UPSTREAM_ERROR');
  }
  return {
    rows,
    columns: Array.isArray(raw.columns) ? raw.columns : [],
    count: raw.count,
    total: raw.total,
    cursor: raw.cursor,
    nextCursor: nextCursorOf(raw.nextCursor),
  };
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortedError());
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortedError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function createJob(ctx, type, value, signal) {
  ensureNotAborted(signal);
  const spec = TOOLS[type];
  const data = await callTool(ctx, spec.create, { [spec.input]: value });
  const jobId = data?.jobId;
  if (typeof jobId !== 'string' || !jobId) {
    throw codedError('上游创建任务响应缺少 jobId', 'OBJECT_UPSTREAM_ERROR');
  }
  return jobId;
}

async function waitJob(ctx, type, jobId, options) {
  const signal = options?.signal;
  const deadline = Date.now() + (options?.timeoutMs || JOB_TIMEOUT_MS);
  for (;;) {
    ensureNotAborted(signal);
    const job = await callTool(ctx, TOOLS[type].job, { jobId });
    const status = String(job?.status || '').toLowerCase();
    if (TERMINAL.has(status)) {
      if (status === 'failed') {
        throw codedError(`上游抓取任务失败：${job?.error || '未知原因'}`, 'OBJECT_UPSTREAM_ERROR');
      }
      return job;
    }
    if (Date.now() >= deadline) {
      throw codedError(`等待上游抓取任务超时（最后状态：${status || '未知'}）`, 'OBJECT_UPSTREAM_ERROR');
    }
    await sleep(POLL_MS, signal);
  }
}

async function fetchPage(ctx, type, jobId, limit, cursor) {
  const args = { jobId, limit };
  if (cursor) args.cursor = String(cursor);
  const raw = await callTool(ctx, TOOLS[type].results, args);
  return parsePage(raw);
}

function parseIndex(text) {
  if (!/^\d+$/.test(text)) throw invalidRef('商家索引必须是非负整数');
  const index = Number(text);
  if (!Number.isSafeInteger(index)) throw invalidRef('商家索引过大');
  return index;
}

function decodeRefPart(text, label) {
  try {
    const decoded = decodeURIComponent(text);
    if (!decoded.trim()) throw new Error('empty');
    return decoded;
  } catch {
    throw invalidRef(`${label}编码无效`);
  }
}

function requireJobId(text) {
  if (!UUID_RE.test(text)) throw invalidRef('jobId 必须是 UUID');
  return text;
}

function parseMap(address) {
  const body = address.slice(4);
  const slash = body.lastIndexOf('/');
  if (slash <= 0 || slash === body.length - 1) {
    throw invalidRef('map 地址应为 map=keyword:<关键词>/<索引> 或 map=job:<jobId>/<索引>');
  }
  const index = parseIndex(body.slice(slash + 1));
  const locator = body.slice(0, slash);
  if (locator.startsWith('keyword:')) {
    return { kind: 'keyword', keyword: decodeRefPart(locator.slice(8), '关键词'), index };
  }
  if (locator.startsWith('job:')) {
    return { kind: 'job', jobId: requireJobId(locator.slice(4)), index };
  }
  throw invalidRef('map 地址缺少 keyword: 或 job: 前缀');
}

function cursorFromQuery(query) {
  const value = new URLSearchParams(query).get('cursor');
  if (value === null || value === '') return '0';
  if (value.length > 512) throw invalidRef('cursor 过长');
  return value;
}

function parseJobAddress(rest) {
  const mark = rest.indexOf('?');
  const jobId = requireJobId(mark < 0 ? rest : rest.slice(0, mark));
  const cursor = mark < 0 ? '0' : cursorFromQuery(rest.slice(mark + 1));
  return { kind: 'job', jobId, cursor };
}

function parsePagedAddress(type, address) {
  const body = address.slice(type.length + 1);
  if (body.startsWith('place:')) {
    return { kind: 'place', place: decodeRefPart(body.slice(6), '地点') };
  }
  if (body.startsWith('job:')) return parseJobAddress(body.slice(4));
  throw invalidRef(`${type} 地址应为 ${type}=place:<地点> 或 ${type}=job:<jobId>`);
}

async function readMapRow(ctx, jobId, index, signal) {
  let cursor = '0';
  let offset = 0;
  for (;;) {
    ensureNotAborted(signal);
    const limit = Math.min(500, index - offset + 1);
    const page = await fetchPage(ctx, 'map', jobId, limit, cursor);
    const local = index - offset;
    if (local < page.rows.length) return page.rows[local];
    if (!page.nextCursor) {
      throw codedError('该线索任务中没有指定索引的商家', 'OBJECT_NOT_FOUND');
    }
    offset += page.rows.length;
    cursor = page.nextCursor;
  }
}

async function resolveMap(address, signal, ctx) {
  const loc = parseMap(address);
  const jobId = loc.kind === 'keyword'
    ? await createJob(ctx, 'map', loc.keyword, signal)
    : loc.jobId;
  await waitJob(ctx, 'map', jobId, { signal, timeoutMs: JOB_TIMEOUT_MS });
  const row = await readMapRow(ctx, jobId, loc.index, signal);
  return { type: 'map', data: { jobId, index: loc.index, fields: row } };
}

function jobPageRef(type, jobId, cursor) {
  return fullRef(`${type}=job:${jobId}?cursor=${encodeURIComponent(cursor)}`);
}

function prevCursorOf(cursor) {
  if (!/^\d+$/.test(cursor)) return null;
  const value = Number(cursor);
  if (!Number.isSafeInteger(value) || value <= 0) return null;
  return String(Math.max(0, value - PAGE_SIZE));
}

function pageLinks(type, jobId, cursor, nextCursor) {
  const links = {};
  if (nextCursor) {
    links.next = { ref: jobPageRef(type, jobId, nextCursor), text: '下一页' };
  }
  const prev = prevCursorOf(cursor);
  if (prev !== null) {
    links.prev = { ref: jobPageRef(type, jobId, prev), text: '上一页' };
  }
  return Object.keys(links).length ? links : undefined;
}

async function resolvePaged(type, address, signal, ctx) {
  const loc = parsePagedAddress(type, address);
  const jobId = loc.kind === 'place'
    ? await createJob(ctx, type, loc.place, signal)
    : loc.jobId;
  await waitJob(ctx, type, jobId, { signal, timeoutMs: JOB_TIMEOUT_MS });
  const cursor = loc.cursor || '0';
  const page = await fetchPage(ctx, type, jobId, PAGE_SIZE, cursor);
  const data = {
    jobId,
    cursor,
    nextCursor: page.nextCursor,
    columns: page.columns,
    count: page.count ?? page.rows.length,
    total: page.total,
    items: page.rows,
  };
  if (loc.place) data.place = loc.place;
  const links = pageLinks(type, jobId, cursor, page.nextCursor);
  return links ? { type, data, links } : { type, data };
}

export async function resolve(address, options, ctx) {
  const signal = options?.signal;
  try {
    if (typeof address !== 'string') throw invalidRef('对象地址必须是字符串');
    if (address.startsWith('map=')) return await resolveMap(address, signal, ctx);
    if (address.startsWith('review=')) return await resolvePaged('review', address, signal, ctx);
    if (address.startsWith('image=')) return await resolvePaged('image', address, signal, ctx);
    throw invalidRef('未知的对象类型地址');
  } catch (error) {
    if (error && !error.code) error.code = 'OBJECT_UPSTREAM_ERROR';
    throw error;
  }
}

function normalizeQuery(query) {
  if (typeof query !== 'string' || !query.trim()) throw new Error('搜索关键词不能为空');
  return query.trim();
}

function recallLimitOf(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 10;
  return Math.min(500, Math.max(1, Math.floor(number)));
}

function rowText(row) {
  const pieces = [];
  for (const [key, value] of Object.entries(row)) {
    if (value === null || value === undefined) continue;
    const text = String(value).replace(/\s+/g, ' ').trim();
    if (!text) continue;
    pieces.push(`${key}: ${text}`);
    if (pieces.join(' | ').length > 700) break;
  }
  return (pieces.join(' | ') || 'Google Maps 商家记录').slice(0, 900);
}

async function runSearch(query, options, ctx) {
  const keyword = normalizeQuery(query);
  const signal = options?.signal;
  const limit = recallLimitOf(options?.recallLimit);
  const jobId = await createJob(ctx, 'map', keyword, signal);
  await waitJob(ctx, 'map', jobId, { signal, timeoutMs: JOB_TIMEOUT_MS });
  const page = await fetchPage(ctx, 'map', jobId, limit, '0');
  return page.rows.slice(0, limit).map((row, index) => ({
    ref: fullRef(`map=job:${jobId}/${index}`),
    text: rowText(row),
  }));
}

export const engine = {
  id: `gateway.search:${ENGINE_NAME}`,
  group: 'gateway.search',
  name: ENGINE_NAME,
  displayName: 'Google Maps 商家线索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['dentists in Austin TX'],
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const results = await runSearch(query, options, ctx);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: messageOf(error) },
        };
      }
    },
  },
};
