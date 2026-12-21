const ADAPTER = 'greenhired-d9f74461';

const SOURCES = {
  job: 'greenhired_d9f74461_get_job',
  jobs: 'greenhired_d9f74461_search_jobs',
  categories: 'greenhired_d9f74461_list_categories',
  account: 'greenhired_d9f74461_get_my_account',
  profile: 'greenhired_d9f74461_get_my_profile',
  applications: 'greenhired_d9f74461_list_my_applications',
  saved: 'greenhired_d9f74461_list_my_saved_jobs',
  company: 'greenhired_d9f74461_get_my_company',
  companyJobs: 'greenhired_d9f74461_list_company_jobs',
};

const SIMPLE = new Map([
  ['job-categories', [SOURCES.categories, 'job-categories']],
  ['my-account', [SOURCES.account, 'my-account']],
  ['my-profile', [SOURCES.profile, 'my-profile']],
  ['my-applications', [SOURCES.applications, 'my-applications']],
  ['my-saved-jobs', [SOURCES.saved, 'my-saved-jobs']],
  ['my-company', [SOURCES.company, 'my-company']],
  ['company-jobs', [SOURCES.companyJobs, 'company-jobs']],
]);

function fail(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function isObj(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function errorMessage(e) {
  if (!e) return '未知错误';
  return e.message ? String(e.message) : String(e);
}

function classify(message) {
  const text = String(message || '');
  if (/not[\s_-]?found|404|no such/i.test(text)) return 'OBJECT_NOT_FOUND';
  if (/unauthor|forbidden|401|403|sign[\s-]?in|oauth|api[\s_-]?key|token|permission|scope/i.test(text)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  return 'UPSTREAM_ERROR';
}

function toUpstreamError(e) {
  const message = errorMessage(e);
  const code = e && (e.code === 'OBJECT_NOT_FOUND' || e.code === 'OBJECT_AUTH_REQUIRED')
    ? e.code
    : classify(message);
  return fail(code, message);
}

function contentText(r) {
  const parts = Array.isArray(r && r.content) ? r.content : [];
  return parts
    .filter(p => p && typeof p.text === 'string')
    .map(p => p.text)
    .join('\n')
    .trim();
}

function checkError(r) {
  if (r && r.isError) {
    const detail = contentText(r) || JSON.stringify((r && r.structuredContent) || {});
    throw fail(classify(detail), detail || '上游返回错误');
  }
  return r;
}

function parsePayload(r) {
  checkError(r);
  if (r && r.structuredContent != null) return r.structuredContent;
  const text = contentText(r);
  if (!text) throw fail('UPSTREAM_ERROR', '上游响应为空');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function asData(payload, label) {
  if (payload == null) throw fail('OBJECT_NOT_FOUND', label + ' 不存在');
  if (typeof payload === 'string') return { text: payload };
  if (Array.isArray(payload)) return { items: payload };
  if (!isObj(payload)) throw fail('UPSTREAM_ERROR', label + ' 响应格式异常');
  return payload;
}

async function invoke(ctx, source, args, signal) {
  let r;
  try {
    r = await ctx.mcp.call(source, args, signal ? { signal } : undefined);
  } catch (e) {
    throw toUpstreamError(e);
  }
  return parsePayload(r);
}

function firstArray(obj) {
  if (Array.isArray(obj)) return obj;
  if (!isObj(obj)) return null;
  const keys = ['jobs', 'items', 'results', 'data'];
  for (const key of keys) {
    if (Array.isArray(obj[key])) return obj[key];
  }
  if (isObj(obj.data)) return firstArray(obj.data);
  if (isObj(obj.jobs)) return firstArray(obj.jobs);
  return null;
}

function cursorFrom(obj, keys) {
  if (!isObj(obj)) return null;
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === 'string' && value.length > 0) return value;
  }
  return null;
}

function nextCursor(payload) {
  if (!isObj(payload)) return null;
  const keys = ['next_cursor', 'nextCursor', 'cursor'];
  const direct = cursorFrom(payload, keys);
  if (direct) return direct;
  return cursorFrom(payload.pagination, keys) || cursorFrom(payload.meta, keys);
}

function pick(obj, keys) {
  if (!isObj(obj)) return undefined;
  for (const key of keys) {
    const value = obj[key];
    if (value != null && value !== '') return value;
  }
  return undefined;
}

function label(value) {
  if (typeof value === 'string') return value.trim();
  if (isObj(value)) return label(value.name || value.title);
  return '';
}

function singleLine(value) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
}

function jobSlug(job) {
  const slug = pick(job, ['slug', 'job_slug', 'jobSlug', 'url_slug']);
  return typeof slug === 'string' && slug.length > 0 ? slug : null;
}

function jobRef(slug) {
  return ADAPTER + '@job=' + encodeURIComponent(slug);
}

function jobText(job, title, slug) {
  const company = label(pick(job, ['company', 'company_name', 'companyName', 'employer']));
  const location = label(pick(job, ['location', 'city', 'country', 'place']));
  const category = label(pick(job, ['category', 'category_name', 'categoryName']));
  const parts = [title, company, location, category].filter(Boolean);
  return singleLine(parts.join(' · ') || slug);
}

function toJobRecord(job) {
  const slug = jobSlug(job);
  if (!slug) return null;
  const title = label(pick(job, ['title', 'name', 'job_title', 'jobTitle'])) || slug;
  return { ref: jobRef(slug), text: jobText(job, title, slug) };
}

function toRefRecord(record) {
  const out = { ref: record.ref };
  if (record.text) out.text = String(record.text);
  return out;
}

function parseSlug(address) {
  const raw = address.slice(4);
  if (!raw) throw fail('OBJECT_INVALID_REF', '缺少职位 slug');
  try {
    return decodeURIComponent(raw);
  } catch {
    throw fail('OBJECT_INVALID_REF', '职位 slug 无效');
  }
}

function decodeCursor(raw) {
  try {
    const value = decodeURIComponent(raw);
    if (!value) throw new Error('empty');
    return value;
  } catch {
    throw fail('OBJECT_INVALID_REF', '游标无效');
  }
}

function assertJobPresent(payload) {
  if (payload == null) throw fail('OBJECT_NOT_FOUND', '职位不存在');
  if (isObj(payload) && (payload.job === null || payload.found === false)) {
    throw fail('OBJECT_NOT_FOUND', '职位不存在');
  }
  return payload;
}

async function resolveJob(ctx, slug, signal) {
  const payload = assertJobPresent(await invoke(ctx, SOURCES.job, { slug }, signal));
  return { type: 'job', data: asData(payload, 'job') };
}

async function resolveSimple(ctx, source, type, signal) {
  const payload = await invoke(ctx, source, {}, signal);
  return { type, data: asData(payload, type) };
}

function jobCollection(items, next) {
  const result = { type: 'jobs', data: { items } };
  if (next) {
    result.links = {
      next: { ref: ADAPTER + '@jobs?cursor=' + encodeURIComponent(next), text: '下一页' },
    };
  }
  return result;
}

async function resolveJobs(ctx, address, signal) {
  const match = /^jobs(?:\?cursor=([^&]+))?$/.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '职位列表地址无效');
  const cursor = match[1] ? decodeCursor(match[1]) : null;
  const args = cursor ? { cursor } : {};
  const payload = await invoke(ctx, SOURCES.jobs, args, signal);
  const raw = firstArray(payload);
  if (!raw) throw fail('UPSTREAM_ERROR', '职位列表响应缺少结果数组');
  const items = raw.map(toJobRecord).filter(Boolean).map(toRefRecord);
  if (raw.length > 0 && items.length === 0) throw fail('UPSTREAM_ERROR', '职位结果缺少可用 slug');
  return jobCollection(items, nextCursor(payload));
}

export async function resolve(address, options, ctx) {
  if (typeof address !== 'string') throw fail('OBJECT_INVALID_REF', '地址无效');
  const signal = options ? options.signal : undefined;
  const mapped = SIMPLE.get(address);
  if (mapped) return resolveSimple(ctx, mapped[0], mapped[1], signal);
  if (address.startsWith('job=')) return resolveJob(ctx, parseSlug(address), signal);
  if (address === 'jobs' || address.startsWith('jobs?')) return resolveJobs(ctx, address, signal);
  throw fail('OBJECT_INVALID_REF', '未知地址');
}

function tokenize(query) {
  if (typeof query !== 'string') return [];
  return query.toLowerCase().split(/\s+/).filter(Boolean);
}

function matchJob(job, terms) {
  const haystack = JSON.stringify(job).toLowerCase();
  return terms.every(term => haystack.includes(term));
}

function matchingJobs(jobs, terms, out, limit) {
  for (const job of jobs) {
    if (out.length >= limit) break;
    const record = toJobRecord(job);
    if (record && matchJob(job, terms)) out.push(record);
  }
}

async function fetchJobPage(ctx, cursor, signal) {
  const args = cursor ? { cursor } : {};
  const payload = await invoke(ctx, SOURCES.jobs, args, signal);
  const jobs = firstArray(payload);
  if (!jobs) throw fail('UPSTREAM_ERROR', '职位搜索响应缺少结果数组');
  return { jobs, next: nextCursor(payload) };
}

async function collectJobs(ctx, terms, limit, signal) {
  const out = [];
  let cursor = null;
  let page = 0;
  while (page < 3 && out.length < limit) {
    const { jobs, next } = await fetchJobPage(ctx, cursor, signal);
    matchingJobs(jobs, terms, out, limit);
    if (!next || next === cursor) break;
    cursor = next;
    page += 1;
  }
  return out;
}

function normalizeLimit(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 10;
  return Math.min(Math.floor(n), 30);
}

async function runSearch(query, options, ctx) {
  const started = Date.now();
  try {
    const terms = tokenize(query);
    if (terms.length === 0) {
      return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message: '查询不能为空' } };
    }
    const limit = normalizeLimit(options ? options.recallLimit : undefined);
    const signal = options ? options.signal : undefined;
    const matched = await collectJobs(ctx, terms, limit, signal);
    const results = matched.slice(0, limit).map(rec => ({ ref: rec.ref, text: singleLine(rec.text) }));
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (e) {
    return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message: errorMessage(e) } };
  }
}

export const engine = {
  id: 'gateway.search:greenhired-d9f74461',
  group: 'gateway.search',
  name: 'greenhired-d9f74461',
  displayName: 'GreenHired 绿色职位',
  capabilities: () => [
    { category: 'general', requiresQuery: true, examples: ['remote renewable energy', 'sustainability manager'] },
  ],
  runtime: { kind: 'search', search: runSearch },
};
