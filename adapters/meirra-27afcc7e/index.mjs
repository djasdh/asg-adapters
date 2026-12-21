const ADAPTER = 'meirra-27afcc7e';
const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const PAGE_SIZE = 20;

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function invalidRef() {
  return fail('无法识别的 Meirra 对象地址', 'OBJECT_INVALID_REF');
}

function textOf(result) {
  const parts = [];
  if (result && Array.isArray(result.content)) {
    for (const part of result.content) {
      if (part && typeof part.text === 'string') parts.push(part.text);
    }
  }
  if (!parts.length && result && result.error && typeof result.error.message === 'string') {
    parts.push(result.error.message);
  }
  return parts.join(' ').trim();
}

function classify(text) {
  const t = (text || '').toLowerCase();
  if (/(api[_ -]?key|unauthori[sz]ed|forbidden|credential|401|403)/.test(t)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/(not found|no such|unknown job|404)/.test(t)) {
    return 'OBJECT_NOT_FOUND';
  }
  return 'UPSTREAM_ERROR';
}

function parsePayload(result) {
  if (result && result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = textOf(result);
  if (!text) throw fail('Meirra 上游未返回内容', 'UPSTREAM_INVALID');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('Meirra 上游返回了无法解析的内容', 'UPSTREAM_INVALID');
  }
}

async function callTool(ctx, source, args) {
  const result = await ctx.mcp.call(source, args);
  if (result && result.isError) {
    const text = textOf(result);
    throw fail(text || 'Meirra 上游调用失败', classify(text));
  }
  const data = parsePayload(result);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw fail('Meirra 上游返回了非对象内容', 'UPSTREAM_INVALID');
  }
  return data;
}

async function resolveAccount(ctx) {
  return { type: 'account', data: await callTool(ctx, 'meirra_get_account', {}) };
}

async function resolveJob(ctx, id) {
  return { type: 'job', data: await callTool(ctx, 'meirra_get_job', { jobId: id }) };
}

function toJobRecord(record) {
  if (!record || typeof record !== 'object') return null;
  const id = record.id ?? record.jobId ?? record.job_id;
  if (typeof id !== 'string' || !UUID_RE.test(id)) return null;
  const label = [record.status, record.type, id]
    .filter((value) => typeof value === 'string' && value)
    .join(' · ');
  return { ref: `${ADAPTER}@job=${id}`, text: label };
}

function listOf(data) {
  for (const key of ['items', 'jobs', 'results', 'data']) {
    if (Array.isArray(data[key])) return data[key];
  }
  throw fail('Meirra 作业列表响应缺少数组字段', 'UPSTREAM_INVALID');
}

async function resolveJobs(ctx, address) {
  const match = /^jobs(?:\?offset=(\d+))?$/.exec(address);
  const offset = match && match[1] ? Number(match[1]) : 0;
  const data = await callTool(ctx, 'meirra_list_jobs', { limit: PAGE_SIZE, offset });
  const raw = listOf(data);
  const items = raw.map(toJobRecord).filter(Boolean);
  const links = {};
  if (offset > 0) {
    links.prev = {
      ref: `${ADAPTER}@jobs?offset=${Math.max(0, offset - PAGE_SIZE)}`,
      text: '上一页作业'
    };
  }
  const total = typeof data.total === 'number' ? data.total : null;
  const hasMore = total !== null ? offset + items.length < total : raw.length === PAGE_SIZE;
  if (hasMore) {
    links.next = {
      ref: `${ADAPTER}@jobs?offset=${offset + PAGE_SIZE}`,
      text: '下一页作业'
    };
  }
  const result = { type: 'jobs', data: { items } };
  if (Object.keys(links).length) result.links = links;
  return result;
}

export async function resolve(address, { signal, version }, ctx) {
  if (typeof address !== 'string') throw invalidRef();
  if (address === 'account') return resolveAccount(ctx);
  if (address === 'jobs' || /^jobs\?offset=\d+$/.test(address)) {
    return resolveJobs(ctx, address);
  }
  const job = /^job=(.+)$/.exec(address);
  if (job && UUID_RE.test(job[1])) return resolveJob(ctx, job[1]);
  throw invalidRef();
}
