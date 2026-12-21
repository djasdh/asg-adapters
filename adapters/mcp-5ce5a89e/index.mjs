const ADAPTER = 'mcp-5ce5a89e';
const REF_PREFIX = `${ADAPTER}@`;

const TOOLS = {
  search: 'search_campus_jobs',
  job: 'get_job_detail',
  company: 'get_company_profile',
  deadlines: 'list_urgent_deadlines',
  stats: 'get_stats',
};

const ID_KEYS = ['id', 'job_id', 'jobId', 'job_no', 'code'];
const TITLE_KEYS = ['title', 'position', 'job_title', 'jobTitle', 'name'];
const COMPANY_KEYS = ['company', 'company_name', 'companyName', 'employer', 'firm'];
const CITY_KEYS = ['city', 'cities', 'location', 'work_city', 'workCity'];
const BATCH_KEYS = ['batch', 'batch_name', 'season', 'type'];
const EDU_KEYS = ['education', 'degree', 'edu'];
const DEADLINE_KEYS = ['deadline', 'end_date', 'endDate', 'apply_deadline', 'applyDeadline', 'expire_at'];
const LIST_KEYS = ['items', 'jobs', 'results', 'list', 'records', 'rows', 'data'];
const JOB_WRAP = ['job', 'data', 'item', 'result', 'detail'];
const COMPANY_WRAP = ['company', 'profile', 'data', 'item', 'result'];
const STATS_WRAP = ['stats', 'summary', 'overview', 'data'];

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function makeRef(type, value) {
  if (value === undefined) return `${REF_PREFIX}${type}`;
  return `${REF_PREFIX}${type}=${encodeURIComponent(String(value))}`;
}

function textOf(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .map((item) => (item && typeof item.text === 'string' ? item.text : ''))
    .filter(Boolean)
    .join('\n');
}

function parseResult(result) {
  if (result && result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = textOf(result).trim();
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function semanticError(message) {
  return /未找到|不存在|没有找到|not found|no such|404/i.test(message)
    || /鉴权|未授权|unauthorized|forbidden|401|403|api.?key/i.test(message);
}

async function invoke(ctx, tool, attempts) {
  let lastError = new Error(`${tool} 调用失败`);
  for (const args of attempts) {
    let result;
    try {
      result = await ctx.mcp.call(tool, args);
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      continue;
    }
    if (result && result.isError) {
      const message = textOf(result) || `${tool} 调用失败`;
      lastError = new Error(message);
      if (semanticError(message)) break;
      continue;
    }
    const data = parseResult(result);
    if (data !== undefined) return data;
    lastError = new Error(`${tool} 返回为空`);
  }
  throw lastError;
}

function pick(obj, keys) {
  if (!isObject(obj)) return undefined;
  for (const key of keys) {
    const value = obj[key];
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value)) {
      if (!value.length) continue;
      return value.map((item) => (typeof item === 'object' ? JSON.stringify(item) : String(item))).join('/');
    }
    if (typeof value === 'object') continue;
    return String(value);
  }
  return undefined;
}

function idOf(obj) {
  return pick(obj, ID_KEYS);
}

function unwrapObject(data, keys) {
  let current = data;
  for (let depth = 0; depth < 3 && isObject(current); depth += 1) {
    const key = keys.find((name) => isObject(current[name]));
    if (!key) break;
    current = current[key];
  }
  if (!isObject(current)) throw fail('上游返回格式异常');
  return current;
}

function hasPayload(obj) {
  return Object.keys(obj).some((key) => key !== 'text');
}

function findList(data, depth = 0) {
  if (Array.isArray(data)) return data;
  if (!isObject(data) || depth > 2) return [];
  for (const key of LIST_KEYS) {
    const value = data[key];
    if (Array.isArray(value)) return value;
    if (isObject(value)) {
      const inner = findList(value, depth + 1);
      if (inner.length) return inner;
    }
  }
  return [];
}

function jobSummary(raw) {
  const parts = [TITLE_KEYS, COMPANY_KEYS, CITY_KEYS, BATCH_KEYS, EDU_KEYS, DEADLINE_KEYS]
    .map((keys) => pick(raw, keys))
    .filter(Boolean);
  return parts.join(' | ').replace(/\s+/g, ' ').trim();
}

function searchAttempts(query, limit) {
  return [
    { query, page: 1, page_size: limit },
    { keyword: query, page: 1, page_size: limit },
    { query, limit },
    { keyword: query, limit },
  ];
}

function searchResults(data, limit) {
  const list = findList(data);
  const results = [];
  for (const row of list) {
    if (!isObject(row)) continue;
    const id = idOf(row);
    if (!id) continue;
    const text = jobSummary(row) || `校招岗位 ${id}`;
    results.push({ ref: makeRef('job', id), text });
    if (results.length >= limit) break;
  }
  return results;
}

function jobAttempts(id) {
  const numeric = /^\d+$/.test(id) ? Number(id) : null;
  const attempts = [];
  if (numeric !== null) attempts.push({ id: numeric });
  attempts.push({ id }, { job_id: id });
  if (numeric !== null) attempts.push({ job_id: numeric });
  return attempts;
}

function companyAttempts(name) {
  return [
    { company: name },
    { name },
    { keyword: name },
    { company_name: name },
  ];
}

async function resolveJob(id, ctx) {
  const raw = await invoke(ctx, TOOLS.job, jobAttempts(id));
  const data = unwrapObject(raw, JOB_WRAP);
  if (!idOf(data) && !pick(data, TITLE_KEYS)) throw fail('岗位数据格式异常');
  const output = { type: 'job', data };
  const company = pick(data, COMPANY_KEYS);
  if (company) {
    output.links = { company: { ref: makeRef('company', company), text: company } };
  }
  return output;
}

async function resolveCompany(name, ctx) {
  const raw = await invoke(ctx, TOOLS.company, companyAttempts(name));
  const data = unwrapObject(raw, COMPANY_WRAP);
  if (!pick(data, COMPANY_KEYS) && !hasPayload(data)) throw fail('企业档案数据格式异常');
  return { type: 'company', data };
}

function deadlineItems(list) {
  const items = [];
  for (const row of list) {
    if (!isObject(row)) continue;
    const id = idOf(row);
    if (!id) continue;
    items.push({
      ref: makeRef('job', id),
      text: jobSummary(row) || `截止提醒岗位 ${id}`,
    });
  }
  return items;
}

async function resolveDeadlines(ctx) {
  const raw = await invoke(ctx, TOOLS.deadlines, [{ limit: 50 }, { page_size: 50 }, {}]);
  const list = findList(raw);
  const items = deadlineItems(list);
  if (list.length && !items.length) throw fail('紧急截止数据缺少岗位标识');
  return { type: 'deadlines', data: { items } };
}

async function resolveStats(ctx) {
  const raw = await invoke(ctx, TOOLS.stats, [{}]);
  const data = unwrapObject(raw, STATS_WRAP);
  if (!hasPayload(data)) throw fail('统计数据格式异常');
  return { type: 'stats', data };
}

function mapError(error) {
  if (error && error.code) return error;
  if (error instanceof URIError) return fail('地址编码无效', 'OBJECT_INVALID_REF');
  const message = (error && error.message) || '读取失败';
  if (/未找到|不存在|没有找到|not found|no such|404/i.test(message)) {
    return fail(message, 'OBJECT_NOT_FOUND');
  }
  if (/鉴权|未授权|unauthorized|forbidden|401|403|api.?key/i.test(message)) {
    return fail(message, 'OBJECT_AUTH_REQUIRED');
  }
  return fail(message);
}

export async function resolve(address, options, ctx) {
  try {
    if (address === 'stats') return await resolveStats(ctx);
    if (address === 'deadlines') return await resolveDeadlines(ctx);
    const job = /^job=(.+)$/.exec(address);
    if (job) return await resolveJob(decodeURIComponent(job[1]), ctx);
    const company = /^company=(.+)$/.exec(address);
    if (company) return await resolveCompany(decodeURIComponent(company[1]), ctx);
    throw fail('未知地址', 'OBJECT_INVALID_REF');
  } catch (error) {
    throw mapError(error);
  }
}

export const engine = {
  id: 'gateway.search:mcp-5ce5a89e',
  group: 'gateway.search',
  name: 'xiaozhaobao',
  displayName: '校招宝岗位搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['上海 2026届 后端开发 秋招', '腾讯 实习 深圳', '算法工程师 提前批'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const elapsed = () => Date.now() - started;
      const text = String(query ?? '').trim();
      if (!text) {
        return { ok: false, latencyMs: elapsed(), error: { kind: 'api', message: '查询词不能为空' } };
      }
      const limit = Math.min(50, Math.max(1, Number(options?.recallLimit) || 20));
      try {
        const data = await invoke(ctx, TOOLS.search, searchAttempts(text, limit));
        return { ok: true, latencyMs: elapsed(), results: searchResults(data, limit) };
      } catch (error) {
        return {
          ok: false,
          latencyMs: elapsed(),
          error: { kind: 'api', message: (error && error.message) || '校招岗位搜索失败' },
        };
      }
    },
  },
};
