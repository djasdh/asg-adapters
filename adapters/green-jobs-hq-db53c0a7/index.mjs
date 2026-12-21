const ADAPTER_ID = 'green-jobs-hq-db53c0a7';
const MAX_LIMIT = 20;
const SOURCES = Object.freeze({
  search: 'green_jobs_hq_search',
  job: 'green_jobs_hq_job',
  company: 'green_jobs_hq_company',
  overview: 'green_jobs_hq_overview',
});
const JOB_URL_RE = /https?:\/\/(?:www\.)?greenjobshq\.com\/jobs?\/[^\s)\]"'<>*]+/gi;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isTextPart(part) {
  return Boolean(part) && part.type === 'text' && typeof part.text === 'string';
}

function responseText(res) {
  const parts = Array.isArray(res.content) ? res.content : [];
  return parts.filter(isTextPart).map((part) => part.text).join('\n').trim();
}

function decodeResponse(res) {
  const text = responseText(res);
  if (res.structuredContent !== undefined && res.structuredContent !== null) {
    return { value: res.structuredContent, text };
  }
  if (!text) return { text: '' };
  try {
    return { value: JSON.parse(text), text };
  } catch {
    return { text };
  }
}

function errorCode(text) {
  if (/unauth|forbidden|401|403|auth/i.test(text)) return 'OBJECT_AUTH_REQUIRED';
  if (/not\s*found|no\s+such|unknown|404|does\s+not\s+exist/i.test(text)) return 'OBJECT_NOT_FOUND';
  return 'OBJECT_UPSTREAM_ERROR';
}

function raise(res) {
  const text = responseText(res) || '上游返回错误';
  throw fail(errorCode(text), text);
}

function transportError(error) {
  const message = String(error?.message || error || '上游调用失败');
  return fail(errorCode(message), message);
}

async function call(ctx, source, args) {
  let res;
  try {
    res = await ctx.mcp.call(source, args);
  } catch (error) {
    throw transportError(error);
  }
  if (!res) throw fail('OBJECT_UPSTREAM_ERROR', '上游未返回结果');
  if (res.isError) raise(res);
  return decodeResponse(res);
}

function cleanLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function compact(value) {
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (item === undefined || item === null) continue;
    const text = String(item).trim();
    if (text) out[key] = item;
  }
  return out;
}

function nonEmpty(payload) {
  return Object.keys(payload).length > 0 ? payload : null;
}

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return String(value);
  }
}

function urlParts(url) {
  try {
    const parsed = new URL(url);
    const segments = parsed.pathname.split('/').filter(Boolean);
    const last = segments[segments.length - 1];
    return { slug: last ? safeDecode(last) : undefined, path: parsed.pathname };
  } catch {
    return {};
  }
}

function firstString(record, keys) {
  if (!isRecord(record)) return undefined;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string') {
      const text = value.trim();
      if (text) return text;
    }
    if (typeof value === 'number') return String(value);
  }
  return undefined;
}

function slugFromCompanyString(value) {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return /^[a-z0-9][a-z0-9._-]*$/i.test(text) ? text : undefined;
}

function nestedCompany(job) {
  if (isRecord(job.company)) return job.company;
  if (isRecord(job.employer)) return job.employer;
  return {};
}

function companyName(job) {
  if (typeof job.company === 'string') {
    return firstString(job, ['companyName', 'employerName']) || job.company;
  }
  const nested = nestedCompany(job);
  return firstString(nested, ['name', 'title']) || firstString(job, ['companyName', 'employerName', 'employer']);
}

function companyPayloadOf(job) {
  const nested = nestedCompany(job);
  const slug =
    firstString(job, ['companySlug', 'company_slug']) ||
    firstString(nested, ['slug', 'company', 'companySlug']) ||
    slugFromCompanyString(job.company);
  const id = firstString(nested, ['id']);
  const url =
    firstString(nested, ['url', 'profileUrl', 'link']) ||
    firstString(job, ['companyUrl', 'company_url']);
  return nonEmpty(compact({ id, slug, url }));
}

function jobPayloadFromRecord(record) {
  const url = firstString(record, ['url', 'jobUrl', 'pageUrl', 'absoluteUrl', 'link']);
  const id = firstString(record, ['id', 'jobId', 'job_id', 'uuid']);
  let slug = firstString(record, ['slug', 'jobSlug', 'job_slug']);
  if (!slug && url) slug = urlParts(url).slug;
  return nonEmpty(compact({ id, slug, url }));
}

function refFor(type, payload) {
  const token = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `${ADAPTER_ID}@${type}=v1.${token}`;
}

function plainPayload(text) {
  if (/^https?:\/\//i.test(text)) return compact({ url: text, slug: urlParts(text).slug });
  return compact({ id: text, slug: text });
}

function decodeToken(raw) {
  const text = safeDecode(raw);
  if (!text.startsWith('v1.')) return plainPayload(text);
  try {
    const parsed = JSON.parse(Buffer.from(text.slice(3), 'base64url').toString('utf8'));
    return isRecord(parsed) ? compact(parsed) : {};
  } catch {
    return {};
  }
}

function jobVariants(payload) {
  const key = payload.id || payload.slug;
  const out = [];
  if (key) {
    const slug = payload.slug || key;
    out.push({ id: key }, { jobId: key }, { slug }, { job_id: key });
  }
  if (payload.url) out.push({ url: payload.url });
  return out;
}

function companyVariants(payload) {
  const key = payload.slug || payload.id;
  const out = [];
  if (key) out.push({ company: key }, { slug: key }, { id: key });
  if (payload.url) out.push({ url: payload.url });
  return out;
}

async function callVariants(ctx, source, variants) {
  let lastError;
  for (const args of variants) {
    try {
      return await call(ctx, source, args);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || fail('OBJECT_NOT_FOUND', '缺少可用的定位信息');
}

function objectData(value, text) {
  if (isRecord(value)) return value;
  if (Array.isArray(value)) return { items: value };
  if (value !== undefined && value !== null) return { text: String(value) };
  return { text };
}

function meaningful(data) {
  if (Object.keys(data).length > 1) return data;
  const text = typeof data.text === 'string' ? data.text.trim() : '';
  if (!text) throw fail('OBJECT_NOT_FOUND', '上游未返回对象内容');
  return data;
}

function pickDetail(value, keys) {
  if (!isRecord(value)) return value;
  for (const key of keys) {
    if (isRecord(value[key])) return value[key];
  }
  return value;
}

function findJobList(root) {
  if (Array.isArray(root)) return root.filter(isRecord);
  if (!isRecord(root)) return [];
  for (const key of ['jobs', 'items', 'results', 'records']) {
    if (Array.isArray(root[key])) return root[key].filter(isRecord);
  }
  return [];
}

function extractJobRecords(value) {
  for (const root of [value, value?.data, value?.result]) {
    const list = findJobList(root);
    if (list.length > 0) return list;
  }
  return [];
}

function textJob(url, text) {
  const line = String(text).split(/\r?\n/).find((item) => item.includes(url)) || url;
  const shown = cleanLine(line.replace(url, ''));
  return { url, slug: urlParts(url).slug, title: shown || undefined };
}

function textJobs(text) {
  const matches = String(text).matchAll(JOB_URL_RE);
  const urls = Array.from(matches, (match) => match[0].replace(/[.,;:]+$/, ''));
  return [...new Set(urls)].map((url) => textJob(url, text));
}

function locationText(record) {
  const location = record.location;
  if (isRecord(location)) {
    const text = cleanLine([location.city, location.country, location.name].filter(Boolean).join(', '));
    if (text) return text;
  }
  return firstString(record, ['location', 'city', 'country']) || '';
}

function jobLine(record) {
  const title = firstString(record, ['title', 'name', 'position', 'role']) || 'Climate job';
  const company = companyName(record);
  const location = locationText(record);
  const url = firstString(record, ['url', 'jobUrl', 'pageUrl', 'absoluteUrl', 'link']);
  return cleanLine([title, company, location, url].filter(Boolean).join(' | '));
}

function jobCompanyLink(job) {
  const payload = companyPayloadOf(job);
  if (!payload) return null;
  const link = { ref: refFor('company', payload) };
  const text = companyName(job);
  if (text) link.text = cleanLine(text);
  return link;
}

async function searchRecords(query, limit, ctx) {
  const response = await call(ctx, SOURCES.search, { query, limit });
  const records = extractJobRecords(response.value);
  if (records.length > 0) return records;
  return textJobs(response.text);
}

function toSearchResult(record) {
  const payload = jobPayloadFromRecord(record);
  if (!payload) return null;
  return { ref: refFor('job', payload), text: jobLine(record) };
}

async function resolveJobPayload(payload, ctx) {
  const response = await callVariants(ctx, SOURCES.job, jobVariants(payload));
  const data = meaningful(objectData(response.value, response.text));
  const core = pickDetail(data, ['job', 'item', 'data', 'result']);
  const company = jobCompanyLink(core) || jobCompanyLink(data);
  if (company) return { type: 'job', data, links: { company } };
  return { type: 'job', data };
}

async function resolveFoundJob(query, ctx) {
  if (!query) throw fail('OBJECT_INVALID_REF', 'find: 后需要关键词');
  const records = await searchRecords(query, 5, ctx);
  for (const record of records) {
    const payload = jobPayloadFromRecord(record);
    if (payload) return resolveJobPayload(payload, ctx);
  }
  throw fail('OBJECT_NOT_FOUND', '未找到匹配职位');
}

async function resolveJob(raw, ctx) {
  if (raw.startsWith('find:')) {
    return resolveFoundJob(safeDecode(raw.slice(5)), ctx);
  }
  return resolveJobPayload(decodeToken(raw), ctx);
}

async function resolveCompanyPayload(payload, ctx) {
  const response = await callVariants(ctx, SOURCES.company, companyVariants(payload));
  const data = meaningful(objectData(response.value, response.text));
  return { type: 'company', data };
}

async function resolveFoundCompany(query, ctx) {
  if (!query) throw fail('OBJECT_INVALID_REF', 'find: 后需要关键词');
  const records = await searchRecords(query, 5, ctx);
  for (const record of records) {
    const payload = companyPayloadOf(record);
    if (payload) return resolveCompanyPayload(payload, ctx);
  }
  throw fail('OBJECT_NOT_FOUND', '未找到匹配公司');
}

async function resolveCompany(raw, ctx) {
  if (raw.startsWith('find:')) {
    return resolveFoundCompany(safeDecode(raw.slice(5)), ctx);
  }
  return resolveCompanyPayload(decodeToken(raw), ctx);
}

async function resolveOverview(ctx) {
  const response = await call(ctx, SOURCES.overview, {});
  const data = meaningful(objectData(response.value, response.text));
  return { type: 'overview', data };
}

export async function resolve(address, _options, ctx) {
  let raw = String(address || '').trim();
  if (raw.startsWith(`${ADAPTER_ID}@`)) raw = raw.slice(ADAPTER_ID.length + 1);
  if (raw === 'overview') return resolveOverview(ctx);
  const match = /^(job|company)=(.+)$/.exec(raw);
  if (!match) throw fail('OBJECT_INVALID_REF', `无法识别的地址：${raw}`);
  return match[1] === 'job' ? resolveJob(match[2], ctx) : resolveCompany(match[2], ctx);
}

function searchLimit(options) {
  const raw = Number(options?.recallLimit);
  if (!Number.isFinite(raw) || raw <= 0) return 10;
  return Math.min(MAX_LIMIT, Math.max(1, Math.trunc(raw)));
}

function searchFailure(started, message) {
  return {
    ok: false,
    latencyMs: Math.max(0, Date.now() - started),
    error: { kind: 'api', message },
  };
}

export const engine = {
  id: 'gateway.search:green-jobs-hq-db53c0a7',
  group: 'gateway.search',
  name: 'green-jobs-hq',
  displayName: 'Green Jobs HQ',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['offshore wind project manager', 'remote solar software engineer', 'battery storage engineering Europe'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const q = cleanLine(query);
      if (!q) return searchFailure(started, '请输入搜索关键词');
      if (options?.signal?.aborted) return searchFailure(started, '搜索已取消');
      try {
        const limit = searchLimit(options);
        const records = await searchRecords(q, limit, ctx);
        const results = records.map(toSearchResult).filter(Boolean).slice(0, limit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return searchFailure(started, error?.message || '搜索失败');
      }
    },
  },
};
