const ADAPTER = 'postly-9b2c853e';
const MCP_TOOL = 'postly_op';
const ARRAY_KEYS = ['groups', 'campaigns', 'results', 'items', 'history', 'posts', 'rows', 'data', 'list', 'records'];
const LINE_KEYS = ['name', 'title', 'url', 'members', 'member_count', 'privacy', 'location', 'category'];

function fail(code, message) {
  return Object.assign(new Error(message || '读取失败'), { code });
}

function classify(message) {
  const text = String(message || '').toLowerCase();
  if (/oauth|unauthor|not authori|sign.?in|login|401|token/.test(text)) return 'OBJECT_AUTH_REQUIRED';
  if (/not.?found|404|no such|missing/.test(text)) return 'OBJECT_NOT_FOUND';
  return 'UPSTREAM_ERROR';
}

function textContent(response) {
  const content = Array.isArray(response && response.content) ? response.content : [];
  const block = content.find((item) => item && item.type === 'text' && typeof item.text === 'string');
  return block ? block.text : '';
}

function messageOf(payload) {
  if (typeof payload === 'string') return payload;
  const error = payload && payload.error;
  if (typeof error === 'string') return error;
  if (error && typeof error.message === 'string') return error.message;
  if (payload && typeof payload.message === 'string') return payload.message;
  try {
    return JSON.stringify(payload).slice(0, 500);
  } catch {
    return '上游返回错误';
  }
}

function parsePayload(response) {
  if (response && response.isError) {
    const message = textContent(response) || '上游工具调用失败';
    throw fail(classify(message), message);
  }
  if (response && response.structuredContent && typeof response.structuredContent === 'object') {
    return response.structuredContent;
  }
  const text = textContent(response);
  if (!text) throw fail('UPSTREAM_ERROR', '上游返回空响应');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function checkPayload(payload) {
  const isObject = payload && typeof payload === 'object' && !Array.isArray(payload);
  if (!isObject) return payload;
  const bad = payload.ok === false || Boolean(payload.error) || /error|unknown|unauth/.test(String(payload.code || ''));
  if (!bad) return payload;
  const message = messageOf(payload);
  throw fail(classify(message), message);
}

async function callOp(op, args, ctx) {
  const response = await ctx.mcp.call(MCP_TOOL, { op, ...args });
  return checkPayload(parsePayload(response));
}

function pickArray(value, depth = 0) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object' || depth > 4) return null;
  for (const key of ARRAY_KEYS) {
    if (key in value) {
      const found = pickArray(value[key], depth + 1);
      if (found) return found;
    }
  }
  return null;
}

function compact(value) {
  const result = {};
  for (const [key, item] of Object.entries(value)) {
    if (item !== undefined && item !== null && item !== '') result[key] = item;
  }
  return result;
}

function parseQuery(address, tag) {
  const prefix = `${tag}?`;
  if (typeof address !== 'string' || !address.startsWith(prefix)) {
    throw fail('OBJECT_INVALID_REF', '未知地址');
  }
  return new URLSearchParams(address.slice(prefix.length));
}

function parseRank(raw) {
  if (typeof raw !== 'string' || !/^[1-9]\d{0,3}$/.test(raw)) {
    throw fail('OBJECT_INVALID_REF', 'n 必须是正整数');
  }
  return Number(raw);
}

function parseGroupRef(address) {
  const params = parseQuery(address, 'finder');
  const niche = (params.get('niche') || '').trim();
  if (!niche) throw fail('OBJECT_INVALID_REF', '缺少群组查询主题');
  const location = (params.get('location') || '').trim();
  return { niche, location: location || undefined, n: parseRank(params.get('n')) };
}

function parsePostRef(address) {
  const params = parseQuery(address, 'history');
  const days = params.get('days');
  if (typeof days !== 'string' || !/^[1-9]\d{0,2}$/.test(days)) {
    throw fail('OBJECT_INVALID_REF', 'days 必须是正整数');
  }
  const tz = (params.get('tz') || '').trim();
  return { days: Number(days), tz: tz || undefined, n: parseRank(params.get('n')) };
}

function itemObject(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  return { value };
}

function groupRef(niche, location, n) {
  const params = new URLSearchParams({ niche });
  if (location) params.set('location', location);
  params.set('n', String(n));
  return `${ADAPTER}@group=finder?${params.toString()}`;
}

function singleLine(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

function displayValue(value) {
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

function groupLine(item) {
  if (!item || typeof item !== 'object') return singleLine(item);
  const parts = LINE_KEYS
    .filter((key) => item[key] !== undefined && item[key] !== null && item[key] !== '')
    .map((key) => `${key}=${displayValue(item[key])}`);
  if (!parts.length) return singleLine(JSON.stringify(item));
  return singleLine(parts.join(' | '));
}

function searchLimit(options) {
  const raw = options && options.recallLimit;
  const value = Number.isFinite(raw) ? Math.floor(raw) : 10;
  return Math.max(1, Math.min(value, 30));
}

async function readUser(ctx) {
  const payload = await callOp('business.name', {}, ctx);
  if (payload === null || payload === undefined) throw fail('OBJECT_NOT_FOUND', '未返回当前账号信息');
  return { type: 'user', data: itemObject(payload) };
}

async function readGroup(address, ctx) {
  const query = parseGroupRef(address);
  const payload = await callOp('finder.search', compact({ niche: query.niche, location: query.location }), ctx);
  const rows = pickArray(payload);
  if (!rows || query.n > rows.length) throw fail('OBJECT_NOT_FOUND', '该查询下没有指定序号的群组');
  return { type: 'group', data: itemObject(rows[query.n - 1]) };
}

async function readPost(address, ctx) {
  const query = parsePostRef(address);
  const payload = await callOp('posting.history', compact({ days: query.days, tz: query.tz }), ctx);
  const rows = pickArray(payload);
  if (!rows || query.n > rows.length) throw fail('OBJECT_NOT_FOUND', '该时间范围内没有指定序号的发帖记录');
  return { type: 'post', data: itemObject(rows[query.n - 1]) };
}

export async function resolve(address, { signal, version }, ctx) {
  if (address === 'me') return readUser(ctx);
  if (typeof address === 'string' && address.startsWith('finder?')) return readGroup(address, ctx);
  if (typeof address === 'string' && address.startsWith('history?')) return readPost(address, ctx);
  throw fail('OBJECT_INVALID_REF', '未知地址');
}

export const engine = {
  id: 'gateway.search:postly-9b2c853e',
  group: 'gateway.search',
  name: 'postly-9b2c853e',
  displayName: 'Postly 群组搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['home renovation Tel Aviv', 'כירורגיה פלסטית תל אביב']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const niche = String(query || '').trim();
        if (!niche) return { ok: true, latencyMs: Date.now() - started, results: [] };
        const payload = await callOp('finder.search', { niche }, ctx);
        const rows = pickArray(payload) || [];
        const results = rows.slice(0, searchLimit(options)).map((item, index) => ({
          ref: groupRef(niche, undefined, index + 1),
          text: groupLine(item)
        }));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error.message || '搜索失败' }
        };
      }
    }
  }
};
