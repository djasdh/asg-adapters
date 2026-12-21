const ADAPTER_ID = 'maps-agent-bfbb6675';
const PREFIX = `${ADAPTER_ID}@`;
const DEFAULT_SEARCH_LIMIT = 10;
const MAX_SEARCH_LIMIT = 20;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function invalidRef() {
  return fail('OBJECT_INVALID_REF', '未知地址');
}

function idString(value) {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function safeDecode(raw) {
  try {
    return decodeURIComponent(raw.replace(/\+/g, ' ')).trim();
  } catch {
    return '';
  }
}

function decodeAfter(local, prefix) {
  const value = safeDecode(local.slice(prefix.length));
  if (!value) throw invalidRef();
  return value;
}

function localPart(address) {
  if (typeof address !== 'string') throw invalidRef();
  if (!address.startsWith(PREFIX)) throw invalidRef();
  const local = address.slice(PREFIX.length);
  if (!local) throw invalidRef();
  return local;
}

function errorText(result) {
  const content = result && Array.isArray(result.content) ? result.content : [];
  for (const part of content) {
    if (part && part.type === 'text' && typeof part.text === 'string' && part.text.trim()) {
      return part.text.trim();
    }
  }
  return '';
}

function upstreamError(result) {
  const text = errorText(result) || '上游工具调用失败';
  const lower = text.toLowerCase();
  if (/(auth|unauthor|api[_ -]?key|sign[ -]?in|401|403)/.test(lower)) {
    return fail('OBJECT_AUTH_REQUIRED', text.slice(0, 300));
  }
  if (/(not found|no result|unknown|no such|does not exist|未找到|找不到)/.test(lower)) {
    return fail('OBJECT_NOT_FOUND', text.slice(0, 300));
  }
  return fail('OBJECT_UPSTREAM_ERROR', text.slice(0, 300));
}

function parseStructuredText(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

function extractData(result) {
  if (result && result.structuredContent && typeof result.structuredContent === 'object' && !Array.isArray(result.structuredContent)) {
    return result.structuredContent;
  }
  const content = result && Array.isArray(result.content) ? result.content : [];
  for (const part of content) {
    if (!part || part.type !== 'text') continue;
    const parsed = parseStructuredText(part.text);
    if (parsed) return parsed;
  }
  return null;
}

async function callTool(ctx, tool, args) {
  const result = await ctx.mcp.call(tool, args);
  if (!result || result.isError) throw upstreamError(result);
  const data = extractData(result);
  if (!data) throw fail('OBJECT_INVALID_RESPONSE', '上游返回内容无法解析');
  return data;
}

function searchLimit(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return DEFAULT_SEARCH_LIMIT;
  return Math.min(MAX_SEARCH_LIMIT, Math.max(1, Math.trunc(numeric)));
}

function textField(object, key, fallback = '') {
  const value = object && object[key];
  if (typeof value === 'string' && value.trim()) return value.trim();
  return fallback;
}

function normalizeLine(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

function toSearchResult(item) {
  if (!item || typeof item !== 'object') return null;
  const rawId = idString(item.id);
  if (!rawId) return null;
  const title = textField(item, 'title', rawId);
  const summary = textField(item, 'summary');
  const url = textField(item, 'url');
  const text = normalizeLine([title, summary, url].filter(Boolean).join(' — '));
  return {
    ref: `${PREFIX}page=id:${encodeURIComponent(rawId)}`,
    text
  };
}

function collectResults(data, max) {
  const list = data && Array.isArray(data.results) ? data.results : [];
  const results = [];
  for (const item of list) {
    if (results.length >= max) break;
    const normalized = toSearchResult(item);
    if (normalized) results.push(normalized);
  }
  return results;
}

function searchFailure(startedAt, message) {
  return {
    ok: false,
    latencyMs: Date.now() - startedAt,
    error: { kind: 'api', message }
  };
}

async function readTerm(local, ctx) {
  const term = decodeAfter(local, 'term=');
  const data = await callTool(ctx, 'define_term', { term });
  return { type: 'term', data };
}

async function readPage(local, ctx) {
  if (local.startsWith('page=id:')) {
    const id = decodeAfter(local, 'page=id:');
    const data = await callTool(ctx, 'fetch', { id });
    return { type: 'page', data };
  }
  if (local.startsWith('page=term:')) {
    const term = decodeAfter(local, 'page=term:');
    const termData = await callTool(ctx, 'define_term', { term });
    const id = idString(termData.id);
    if (!id) throw fail('OBJECT_INVALID_RESPONSE', '术语结果缺少页面 id');
    const data = await callTool(ctx, 'fetch', { id });
    return { type: 'page', data };
  }
  throw invalidRef();
}

async function readRanking(local, ctx) {
  const scope = local.slice('ranking='.length);
  if (scope !== 'maps' && scope !== 'ai_answers') throw invalidRef();
  const data = await callTool(ctx, 'get_ranking_factors', { scope });
  return { type: 'ranking', data };
}

async function readPlans(ctx) {
  const data = await callTool(ctx, 'get_plans', {});
  return { type: 'ranking_plans', data };
}

async function readChangelog(ctx) {
  const data = await callTool(ctx, 'get_changes', {});
  return { type: 'changelog', data };
}

async function readObject(address, ctx) {
  const local = localPart(address);
  if (local.startsWith('term=')) return readTerm(local, ctx);
  if (local.startsWith('page=')) return readPage(local, ctx);
  if (local.startsWith('ranking=')) return readRanking(local, ctx);
  if (local === 'plans=current') return readPlans(ctx);
  if (local === 'changelog=latest') return readChangelog(ctx);
  throw invalidRef();
}

export async function resolve(address, context, ctx) {
  return readObject(address, ctx);
}

export const engine = {
  id: 'gateway.search:maps-agent-bfbb6675',
  group: 'gateway.search',
  name: 'maps-agent-bfbb6675',
  displayName: 'Maps Agent 本地商家知识库',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['map pack', 'Google Business Profile categories', 'review gating']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      try {
        const q = typeof query === 'string' ? query.trim() : '';
        if (!q) return searchFailure(startedAt, '查询词不能为空');
        const limit = searchLimit(options && options.recallLimit);
        const data = await callTool(ctx, 'search', { query: q, limit });
        const results = collectResults(data, limit);
        return { ok: true, latencyMs: Date.now() - startedAt, results };
      } catch (error) {
        const message = error && error.message ? error.message : '搜索失败';
        return searchFailure(startedAt, message);
      }
    }
  }
};
