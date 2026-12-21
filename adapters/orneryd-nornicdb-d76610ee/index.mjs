const ADAPTER_ID = 'orneryd-nornicdb-d76610ee';
const REF_PREFIX = `${ADAPTER_ID}@`;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;

function codedError(message, code) {
  return Object.assign(new Error(message), { code });
}

function errorMessage(error) {
  if (error && typeof error.message === 'string' && error.message.trim()) {
    return error.message.trim();
  }
  return String(error || '未知错误');
}

function classifyUpstreamError(message) {
  const text = String(message || '').toLowerCase();
  if (/unauthor|forbidden|401|403|auth|token|credential/.test(text)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/not found|no such|does not exist|404|unknown memory/.test(text)) {
    return 'OBJECT_NOT_FOUND';
  }
  return 'UPSTREAM_ERROR';
}

function resultErrorText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const parts = content
    .map((item) => (item && typeof item.text === 'string' ? item.text.trim() : ''))
    .filter(Boolean);
  if (parts.length) return parts.join(' ');
  return result?.error?.message || '上游返回工具错误';
}

function parseTextResult(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const textItem = content.find((item) => item?.type === 'text' && typeof item.text === 'string');
  const text = textItem?.text ?? content[0]?.text;
  if (typeof text !== 'string' || !text.trim()) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function unwrapResult(result, allowText) {
  if (result?.isError) {
    const message = resultErrorText(result);
    throw codedError(message, classifyUpstreamError(message));
  }
  if (result?.structuredContent !== undefined && result?.structuredContent !== null) {
    return result.structuredContent;
  }
  const parsed = parseTextResult(result);
  if (parsed === null) {
    throw codedError('上游未返回可解析的内容', 'UPSTREAM_INVALID_RESPONSE');
  }
  if (typeof parsed === 'string' && !allowText) {
    throw codedError('上游返回了非结构化文本，无法作为对象读取', 'UPSTREAM_INVALID_RESPONSE');
  }
  return parsed;
}

function unwrapObject(value, emptyMessage) {
  let current = value;
  if (Array.isArray(current)) {
    if (current.length !== 1) throw codedError(emptyMessage, 'OBJECT_NOT_FOUND');
    current = current[0];
  }
  if (!current || typeof current !== 'object' || Array.isArray(current)) {
    throw codedError('上游对象格式无效', 'UPSTREAM_INVALID_RESPONSE');
  }
  return current;
}

function extractMemoryObject(value, requestedId) {
  let record = unwrapObject(value, '上游未返回唯一记忆对象');
  for (const key of ['memory', 'node', 'result', 'data']) {
    const nested = record[key];
    if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
      record = nested;
      break;
    }
  }
  const id = record.id ?? record.memory_id ?? record.node_id;
  if (typeof id !== 'string' && typeof id !== 'number') {
    throw codedError('上游记忆对象缺少 id', 'UPSTREAM_INVALID_RESPONSE');
  }
  if (String(id) !== requestedId) {
    throw codedError('上游返回的记忆 ID 与请求不一致', 'UPSTREAM_INVALID_RESPONSE');
  }
  return record;
}

function extractSchemaObject(value) {
  if (typeof value === 'string' && value.trim()) {
    return { text: value.trim() };
  }
  if (Array.isArray(value)) {
    return { items: value };
  }
  if (value && typeof value === 'object') {
    return value;
  }
  throw codedError('上游未返回有效的图模式', 'UPSTREAM_INVALID_RESPONSE');
}

function normalizeLimit(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return DEFAULT_LIMIT;
  return Math.max(1, Math.min(MAX_LIMIT, Math.trunc(parsed)));
}

function extractRows(value) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return [];
  for (const key of ['results', 'memories', 'items', 'nodes', 'data']) {
    const candidate = value[key];
    if (Array.isArray(candidate)) return candidate;
    if (candidate && Array.isArray(candidate.results)) return candidate.results;
  }
  return [];
}

function memoryId(row) {
  if (!row || typeof row !== 'object') return '';
  const id = row.id ?? row.memory_id ?? row.node_id
    ?? row.memory?.id ?? row.node?.id ?? row.node?.properties?.id;
  if (typeof id !== 'string' && typeof id !== 'number') return '';
  return String(id).trim();
}

function singleLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function memoryContent(row) {
  const props = row?.node?.properties ?? row?.properties ?? {};
  const value = row?.content ?? row?.text ?? row?.memory ?? row?.summary
    ?? row?.title ?? row?.name ?? props.content ?? props.text ?? props.title;
  return singleLine(value);
}

function toSearchResult(row) {
  const id = memoryId(row);
  if (!id) return null;
  const content = memoryContent(row);
  const text = content ? `${id}: ${content}`.slice(0, 500) : `记忆 ${id}`;
  return {
    ref: `${REF_PREFIX}memory=${encodeURIComponent(id)}`,
    text
  };
}

function dedupeResults(results) {
  const seen = new Set();
  const output = [];
  for (const item of results) {
    if (!item || seen.has(item.ref)) continue;
    seen.add(item.ref);
    output.push(item);
  }
  return output;
}

function callUpstream(ctx, tool, args, signal) {
  if (!ctx?.mcp || typeof ctx.mcp.call !== 'function') {
    throw codedError('当前运行环境未提供 ctx.mcp.call', 'UPSTREAM_UNAVAILABLE');
  }
  return signal ? ctx.mcp.call(tool, args, { signal }) : ctx.mcp.call(tool, args);
}

function decodeMemoryId(raw) {
  let id;
  try {
    id = decodeURIComponent(raw);
  } catch {
    throw codedError('记忆地址编码无效', 'OBJECT_INVALID_REF');
  }
  if (!id || id.length > 512 || /[\u0000-\u001f]/.test(id)) {
    throw codedError('记忆地址无效', 'OBJECT_INVALID_REF');
  }
  return id;
}

async function resolveMemory(address, options, ctx) {
  const match = /^memory=([\s\S]+)$/.exec(address);
  if (!match) return null;
  const id = decodeMemoryId(match[1]);
  const result = await callUpstream(ctx, 'nornicdb_get_memory', { id }, options?.signal);
  const value = unwrapResult(result, false);
  return {
    type: 'memory',
    data: extractMemoryObject(value, id),
    links: {
      schema: {
        ref: `${REF_PREFIX}schema=current`,
        text: '当前图模式'
      }
    }
  };
}

async function resolveSchema(options, ctx) {
  const result = await callUpstream(ctx, 'nornicdb_get_schema', {}, options?.signal);
  const value = unwrapResult(result, true);
  return { type: 'schema', data: extractSchemaObject(value) };
}

export async function resolve(address, options = {}, ctx) {
  if (typeof address !== 'string' || !address) {
    throw codedError('未知地址', 'OBJECT_INVALID_REF');
  }
  if (address === 'schema=current') {
    return resolveSchema(options, ctx);
  }
  const memory = await resolveMemory(address, options, ctx);
  if (memory) return memory;
  throw codedError('未知地址', 'OBJECT_INVALID_REF');
}

async function runSearch(query, options, ctx) {
  const started = Date.now();
  try {
    const text = String(query ?? '').trim();
    if (!text) throw codedError('查询条件不能为空', 'SEARCH_INVALID_QUERY');
    const limit = normalizeLimit(options?.recallLimit);
    const result = await callUpstream(
      ctx,
      'nornicdb_search_memory',
      { query: text, limit },
      options?.signal
    );
    const value = unwrapResult(result, false);
    const results = dedupeResults(
      extractRows(value).map(toSearchResult).filter(Boolean)
    ).slice(0, limit);
    return { ok: true, latencyMs: Math.max(0, Date.now() - started), results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Math.max(0, Date.now() - started),
      error: { kind: 'api', message: errorMessage(error) }
    };
  }
}

export const engine = {
  id: 'gateway.search:orneryd-nornicdb-d76610ee',
  group: 'gateway.search',
  name: 'orneryd-nornicdb-d76610ee',
  displayName: 'NornicDB 记忆检索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'machine learning neural networks',
        'authentication JWT middleware',
        'database architecture postgresql'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      return runSearch(query, options, ctx);
    }
  }
};
