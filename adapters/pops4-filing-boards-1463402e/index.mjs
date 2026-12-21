const ADAPTER_ID = 'pops4-filing-boards-1463402e';
const TOOL = 'get_company_performance';

function fail(code, message) {
  return Object.assign(new Error(message), code ? { code } : {});
}

function checkSignal(signal) {
  if (signal?.aborted) throw fail('OBJECT_ABORTED', '请求已取消');
}

function responseText(r) {
  const parts = Array.isArray(r?.content) ? r.content : [];
  return parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('\n');
}

function parsePayload(r) {
  if (r?.structuredContent && typeof r.structuredContent === 'object') {
    return r.structuredContent;
  }
  const text = responseText(r).trim();
  if (!text) throw fail('OBJECT_INVALID_RESPONSE', '上游未返回数据');
  try {
    const value = JSON.parse(text);
    if (!value || typeof value !== 'object') throw new Error('not object');
    return value;
  } catch {
    throw fail('OBJECT_INVALID_RESPONSE', '上游返回内容不是有效 JSON 对象');
  }
}

function throwToolError(text) {
  if (/auth|unauthor|401|403|credential|api[ _-]?key|token/i.test(text)) {
    throw fail('OBJECT_AUTH_REQUIRED', '上游需要凭据或当前凭据无效');
  }
  if (/not found|no (?:match|result|company)|unknown company/i.test(text)) {
    throw fail('OBJECT_NOT_FOUND', '未找到对应公司');
  }
  throw fail('OBJECT_UPSTREAM_ERROR', text || '上游工具调用失败');
}

async function callCompany(query, signal, ctx) {
  checkSignal(signal);
  const r = await ctx.mcp.call(TOOL, { q: query });
  checkSignal(signal);
  if (r?.isError) throwToolError(responseText(r).trim());
  return parsePayload(r);
}

function compact(value) {
  let text;
  try {
    text = JSON.stringify(value);
  } catch {
    text = String(value);
  }
  return String(text).replace(/\s+/g, ' ').trim().slice(0, 1200);
}

function candidatesOf(data) {
  if (Array.isArray(data?.candidates)) return data.candidates;
  if (Array.isArray(data)) return data;
  return null;
}

function candidateRef(candidate) {
  const id = candidate?.ticker || candidate?.symbol || candidate?.name || candidate?.company;
  return typeof id === 'string' && id.trim() ? id.trim() : '';
}

function searchResults(query, data, recallLimit) {
  const candidates = candidatesOf(data);
  if (candidates) {
    const limit = Number.isInteger(recallLimit) && recallLimit > 0 ? recallLimit : 10;
    const rows = candidates.slice(0, limit).map((candidate) => {
      const id = candidateRef(candidate);
      return id ? { ref: `${ADAPTER_ID}@company=${encodeURIComponent(id)}`, text: compact(candidate) } : null;
    }).filter(Boolean);
    if (rows.length) return rows;
  }
  const text = compact(data);
  if (!text) return [];
  return [{ ref: `${ADAPTER_ID}@company=${encodeURIComponent(query)}`, text: `POPS4 公司记录：${text}` }];
}

export async function resolve(address, { signal }, ctx) {
  const match = /^company=(.+)$/.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '未知地址');
  let query;
  try {
    query = decodeURIComponent(match[1]).trim();
  } catch {
    throw fail('OBJECT_INVALID_REF', '公司查询词编码无效');
  }
  if (!query) throw fail('OBJECT_INVALID_REF', '公司查询词不能为空');
  const data = await callCompany(query, signal, ctx);
  return { type: 'company', data };
}

export const engine = {
  id: 'gateway.search:pops4-filing-boards-1463402e',
  group: 'gateway.search',
  name: 'pops4-filing-boards-1463402e',
  displayName: 'POPS4 公司查询',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['PEP 公司表现', 'Hoka 母公司', 'CIK 0000077476']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const q = String(query ?? '').trim();
      if (!q) return { ok: false, latencyMs: 0, error: { kind: 'invalid', message: '查询词不能为空' } };
      try {
        const data = await callCompany(q, options?.signal, ctx);
        return { ok: true, latencyMs: Date.now() - started, results: searchResults(q, data, options?.recallLimit) };
      } catch (error) {
        const kind = error?.code === 'OBJECT_AUTH_REQUIRED' ? 'auth' : error?.code === 'OBJECT_ABORTED' ? 'cancelled' : 'api';
        return { ok: false, latencyMs: Date.now() - started, error: { kind, message: error?.message || '公司查询失败' } };
      }
    }
  }
};
