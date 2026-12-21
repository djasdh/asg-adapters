const ADAPTER_ID = 'crp-6eb4b14f';
const SEARCH_ID = 'gateway.search:crp-6eb4b14f';
const GET_TOOLS = ['get_emission_factor'];
const QUERY_TOOLS = ['query_emission_factors', 'search_emission_factors', 'list_emission_factors'];
const AUTH_RE = /(unauthor|forbidden|invalid[_ ]?token|missing[_ ]?token|authenticat|credential|api[_ ]?key|\b401\b|\b403\b)/i;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function errText(err) {
  return String((err && err.message) || err || '未知错误').replace(/\s+/g, ' ').trim();
}

function isAuthError(err) {
  return AUTH_RE.test(errText(err));
}

function parseContent(r) {
  const text = Array.isArray(r && r.content)
    ? r.content.map((c) => (c && typeof c.text === 'string' ? c.text : '')).join('')
    : '';
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function parsePayload(r) {
  if (!r) throw new Error('上游返回为空');
  if (r.isError) throw new Error(errText(r.content ? parseContent(r).text : '上游工具报错'));
  const data = r.structuredContent != null ? r.structuredContent : parseContent(r);
  if (data == null) throw new Error('上游未返回数据');
  return data;
}

async function callFirst(ctx, names, args) {
  let lastErr = null;
  for (const name of names) {
    try {
      const r = await ctx.mcp.call(name, args);
      return parsePayload(r);
    } catch (err) {
      lastErr = err;
      if (isAuthError(err)) throw err;
    }
  }
  throw lastErr || new Error('上游没有可用的只读查询工具');
}

function itemsOf(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return [];
  for (const key of ['items', 'results', 'emission_factors', 'factors', 'records', 'data']) {
    const v = data[key];
    if (Array.isArray(v)) return v;
    if (v && typeof v === 'object') {
      const nested = itemsOf(v);
      if (nested.length) return nested;
    }
  }
  return [];
}

function unwrap(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return data;
  for (const key of ['emission_factor', 'factor', 'item', 'result', 'data']) {
    const v = data[key];
    if (v && typeof v === 'object' && !Array.isArray(v)) return v;
  }
  return data;
}

function rowId(row) {
  if (!row || typeof row !== 'object') return '';
  const raw = row.id ?? row.factor_id ?? row.emission_factor_id ?? row.code ?? row.uuid;
  return raw == null ? '' : String(raw).trim();
}

function normalizeEmission(data) {
  const row = unwrap(data);
  if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('上游返回的不是排放因子对象');
  if (!rowId(row) && !row.name && !row.title) throw new Error('上游返回缺少排放因子标识');
  const out = { ...row };
  if (!out.id) out.id = rowId(row);
  if (!out.id) throw new Error('上游返回缺少排放因子标识');
  return out;
}

function findExact(data, id) {
  const want = id.toLowerCase();
  for (const row of itemsOf(data)) {
    if (rowId(row).toLowerCase() === want) return row;
  }
  return null;
}

const ID_RE = /^[A-Za-z0-9._:\-]{1,160}$/;

async function fetchEmission(ctx, id) {
  try {
    const got = await callFirst(ctx, GET_TOOLS, { id });
    const row = normalizeEmission(got);
    if (rowId(row).toLowerCase() === id.toLowerCase()) return row;
  } catch (err) {
    if (isAuthError(err)) throw fail('OBJECT_AUTH_REQUIRED', '查询排放因子需要上游授权');
  }
  try {
    const data = await callFirst(ctx, QUERY_TOOLS, { query: id, limit: 5 });
    const row = findExact(data, id);
    if (row) return normalizeEmission(row);
  } catch (err) {
    if (isAuthError(err)) throw fail('OBJECT_AUTH_REQUIRED', '查询排放因子需要上游授权');
  }
  throw fail('OBJECT_NOT_FOUND', '未找到排放因子：' + id);
}

export async function resolve(address, options, ctx) {
  const m = /^emission=([^&=]+)$/.exec(String(address || ''));
  if (!m) throw fail('OBJECT_INVALID_REF', '未知或无效的 CRP 地址');
  let id;
  try {
    id = decodeURIComponent(m[1]);
  } catch {
    throw fail('OBJECT_INVALID_REF', '排放因子 ID 编码无效');
  }
  if (!ID_RE.test(id)) throw fail('OBJECT_INVALID_REF', '排放因子 ID 格式无效');
  const data = await fetchEmission(ctx, id);
  return { type: 'emission', data };
}

function makeRef(row) {
  const id = rowId(row);
  if (!id || !ID_RE.test(id)) return '';
  return ADAPTER_ID + '@emission=' + encodeURIComponent(id);
}

function makeText(row) {
  if (!row || typeof row !== 'object') return '';
  const parts = [row.name, row.title, row.category, row.activity, row.unit, row.value, row.description]
    .filter((v) => v !== undefined && v !== null && String(v).trim() !== '')
    .map((v) => String(v));
  return (rowId(row) ? '[' + rowId(row) + '] ' : '') + parts.join(' | ').replace(/\s+/g, ' ').trim();
}

export const engine = {
  id: SEARCH_ID,
  group: 'gateway.search',
  name: 'crp',
  displayName: 'CRP 排放因子搜索',
  capabilities: () => [{ category: 'general', requiresQuery: true, examples: ['electricity emission factor', 'diesel kg CO2e'] }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const q = String(query || '').replace(/\s+/g, ' ').trim();
      if (!q) return { ok: false, latencyMs: 0, error: { kind: 'input', message: '查询关键词不能为空' } };
      const rawLimit = Number(options && options.recallLimit);
      const limit = Math.min(Math.max(Number.isFinite(rawLimit) ? Math.floor(rawLimit) : 10, 1), 50);
      try {
        const data = await callFirst(ctx, QUERY_TOOLS, { query: q, limit });
        const results = itemsOf(data)
          .slice(0, limit)
          .map((row) => ({ ref: makeRef(row), text: makeText(row) }))
          .filter((r) => r.ref && r.text);
        if (!results.length) {
          return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message: '上游未返回可用的排放因子结果' } };
        }
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: isAuthError(err) ? 'auth' : 'api', message: errText(err) },
        };
      }
    },
  },
};
