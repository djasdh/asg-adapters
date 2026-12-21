const ADAPTER_ID = 'carbon-b8bd9b07';
const SOURCE_GET_PROFILE = 'carbon_b8bd9b07_get_talent_profile';
const SOURCE_GET_ROLE = 'carbon_b8bd9b07_get_role';
const SOURCE_SEARCH = 'carbon_b8bd9b07_search_talent';
const LIST_KEYS = ['talents', 'profiles', 'results', 'items', 'data'];
const TEXT_KEYS = [
  'name', 'fullName', 'displayName', 'firstName', 'headline', 'title',
  'location', 'skills', 'experienceYears', 'summary',
];

function fail(message, code = 'OBJECT_INVALID_REF') {
  throw Object.assign(new Error(message), { code });
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseId(address, type) {
  const prefix = `${type}=`;
  if (typeof address !== 'string' || !address.startsWith(prefix)) fail('未知对象地址');
  const raw = address.slice(prefix.length);
  if (!raw) fail('对象 ID 不能为空');
  let id;
  try {
    id = decodeURIComponent(raw);
  } catch {
    fail('对象 ID 编码无效');
  }
  if (!id || id.length > 200 || /[\s\x00-\x1f/]/.test(id)) fail('对象 ID 格式无效');
  return id;
}

function payload(result) {
  if (result?.isError) fail('Carbon 上游调用失败', 'OBJECT_UPSTREAM_ERROR');
  if (result?.structuredContent !== undefined) return result.structuredContent;
  const text = result?.content?.find?.((part) => part?.type === 'text')?.text;
  if (!text) fail('Carbon 上游没有返回内容', 'OBJECT_UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    fail('Carbon 上游返回了非 JSON 内容', 'OBJECT_UPSTREAM_ERROR');
  }
}

async function callTool(ctx, source, args) {
  try {
    return await ctx.mcp.call(source, args);
  } catch (error) {
    if (/auth|unauthor|forbidden|401|403/i.test(error?.message ?? '')) {
      fail('需要登录并授权 Carbon 公司账号', 'OBJECT_AUTH_REQUIRED');
    }
    throw error;
  }
}

function unwrap(data, key) {
  if (!isObject(data)) fail('未找到请求的对象', 'OBJECT_NOT_FOUND');
  if (!(key in data)) return data;
  if (!isObject(data[key])) fail('未找到请求的对象', 'OBJECT_NOT_FOUND');
  return data[key];
}

export async function resolve(address, _options, ctx) {
  if (typeof address === 'string' && address.startsWith('post=')) {
    const id = parseId(address, 'post');
    const result = await callTool(ctx, SOURCE_GET_ROLE, { id });
    return { type: 'post', data: unwrap(payload(result), 'role') };
  }
  const id = parseId(address, 'carbon');
  const result = await callTool(ctx, SOURCE_GET_PROFILE, { id });
  return { type: 'carbon', data: unwrap(payload(result), 'profile') };
}

function findRecords(root) {
  const queue = [root];
  while (queue.length > 0) {
    const current = queue.shift();
    if (Array.isArray(current)) return current;
    if (!isObject(current)) continue;
    for (const key of LIST_KEYS) {
      if (Array.isArray(current[key])) return current[key];
    }
    queue.push(...Object.values(current));
  }
  return [];
}

function normalizeId(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string') return null;
  const id = value.trim();
  return id || null;
}

function pickId(record) {
  const candidate = isObject(record?.profile) ? record.profile : record;
  if (!isObject(candidate)) return null;
  return normalizeId(candidate.id ?? candidate.talentId ?? candidate.profileId);
}

function stringify(value) {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.map(stringify).filter(Boolean).join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function summaryText(record) {
  const source = isObject(record?.profile) ? record.profile : record;
  const parts = [];
  for (const key of TEXT_KEYS) {
    const text = stringify(source?.[key]).replace(/\s+/g, ' ').trim();
    if (text) parts.push(text);
  }
  const joined = parts.join(' · ').slice(0, 1000);
  return joined || 'Carbon 数据人才档案';
}

function toResult(record) {
  const id = pickId(record);
  if (!id) return null;
  return {
    ref: `${ADAPTER_ID}@carbon=${encodeURIComponent(id)}`,
    text: summaryText(record).replace(/\s+/g, ' ').trim(),
  };
}

function recordsToResults(records) {
  const results = [];
  for (const record of records) {
    const item = toResult(record);
    if (item) results.push(item);
  }
  return results;
}

function clampLimit(recallLimit) {
  const value = Number(recallLimit);
  if (!Number.isFinite(value) || value <= 0) return 10;
  return Math.min(Math.floor(value), 50);
}

function searchFailure(started, error) {
  const message = String(error?.message ?? error ?? '未知错误')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: { kind: 'api', message },
  };
}

export const engine = {
  id: 'gateway.search:carbon-b8bd9b07',
  group: 'gateway.search',
  name: 'carbon',
  displayName: 'Carbon 数据人才',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['Python 数据工程师 伦敦', 'machine learning remote'],
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const text = String(query ?? '').trim();
        if (!text) return searchFailure(started, new Error('查询不能为空'));
        const args = { query: text, limit: clampLimit(options?.recallLimit) };
        const response = await callTool(ctx, SOURCE_SEARCH, args);
        const records = findRecords(payload(response));
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: recordsToResults(records),
        };
      } catch (error) {
        return searchFailure(started, error);
      }
    },
  },
};
