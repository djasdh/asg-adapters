const ADAPTER_ID = 'multi-drive-624d945c';
const SEARCH_TOOL = 'files_search';
const READ_TOOL = 'files_read';
const MAX_RESULTS = 50;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function resultText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const item = content.find((part) => part && part.type === 'text' && typeof part.text === 'string');
  return item ? item.text : '';
}

function toolError(result) {
  const message = (resultText(result) || '上游工具返回错误').slice(0, 500);
  const lower = message.toLowerCase();
  if (/oauth|sign.?in|unauthori[sz]ed|forbidden|401|403|auth/.test(lower)) {
    return fail(message, 'OBJECT_AUTH_REQUIRED');
  }
  if (/not.?found|404|no such|missing/.test(lower)) {
    return fail(message, 'OBJECT_NOT_FOUND');
  }
  return fail(message);
}

function parseResult(result) {
  if (!result) throw fail('上游无响应');
  if (result.isError) throw toolError(result);
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = resultText(result);
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function asArray(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  const listKeys = ['files', 'results', 'items', 'matches', 'documents'];
  for (const key of listKeys) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  for (const wrapper of ['data', 'result', 'response']) {
    const value = payload[wrapper];
    if (!value || typeof value !== 'object') continue;
    for (const key of listKeys) {
      if (Array.isArray(value[key])) return value[key];
    }
  }
  return [];
}

function field(object, names) {
  if (!object || typeof object !== 'object') return '';
  for (const name of names) {
    const value = object[name];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number') return String(value);
  }
  return '';
}

function encodeId(id) {
  return Buffer.from(id, 'utf8').toString('base64url');
}

function decodeId(token) {
  if (!/^[A-Za-z0-9_-]+$/.test(token)) {
    throw fail('文件引用格式无效', 'OBJECT_INVALID_REF');
  }
  let id;
  try {
    id = Buffer.from(token, 'base64url').toString('utf8');
  } catch {
    throw fail('文件引用格式无效', 'OBJECT_INVALID_REF');
  }
  if (!id || id.includes('\0') || encodeId(id) !== token) {
    throw fail('文件引用格式无效', 'OBJECT_INVALID_REF');
  }
  return id;
}

function fileRecord(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const id = field(entry, ['file_id', 'fileId', 'id', 'resource_id', 'resourceId']);
  if (!id) return null;
  const name = field(entry, ['name', 'title', 'filename', 'file_name', 'path']);
  const provider = field(entry, ['provider', 'drive_type', 'driveType', 'platform', 'service']);
  const modified = field(entry, ['modified_time', 'modifiedTime', 'modified', 'updated_at', 'updatedAt']);
  const snippet = field(entry, ['snippet', 'excerpt', 'summary', 'description']);
  const parts = [
    name || id,
    provider ? `[${provider}]` : '',
    modified ? `(${modified})` : '',
    snippet
  ].filter(Boolean);
  const text = parts.join(' ').replace(/\s+/g, ' ').trim().slice(0, 500);
  return {
    ref: `${ADAPTER_ID}@file=${encodeId(id)}`,
    text
  };
}

function collectResults(payload, limit) {
  const seen = new Set();
  const results = [];
  for (const entry of asArray(payload)) {
    const record = fileRecord(entry);
    if (!record || seen.has(record.ref)) continue;
    seen.add(record.ref);
    results.push(record);
    if (results.length >= limit) break;
  }
  return results;
}

export async function resolve(address, { signal } = {}, ctx) {
  const match = /^file=([A-Za-z0-9_-]+)$/.exec(address);
  if (!match) throw fail('未知地址', 'OBJECT_INVALID_REF');
  const id = decodeId(match[1]);
  const result = await ctx.mcp.call(READ_TOOL, { file_id: id }, { signal });
  if (result?.isError) throw toolError(result);
  const payload = parseResult(result);
  const data = payload && typeof payload === 'object' && !Array.isArray(payload)
    ? { ...payload }
    : { content: typeof payload === 'string' ? payload : JSON.stringify(payload) };
  if (data.id === undefined) data.id = id;
  return { type: 'file', data };
}

export const engine = {
  id: 'gateway.search:multi-drive-624d945c',
  group: 'gateway.search',
  name: 'multi-drive-624d945c',
  displayName: 'Multi Drive',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['Northwind contract', 'invoice December']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const q = typeof query === 'string' ? query.trim() : '';
      if (!q) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'validation', message: '查询不能为空' }
        };
      }
      try {
        const result = await ctx.mcp.call(SEARCH_TOOL, { query: q }, { signal: options?.signal });
        if (result?.isError) throw fail(resultText(result) || '搜索失败');
        const payload = parseResult(result);
        const requested = Number(options?.recallLimit);
        const limit = Number.isFinite(requested) && requested > 0
          ? Math.min(Math.floor(requested), MAX_RESULTS)
          : 20;
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: collectResults(payload, limit)
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || '搜索失败' }
        };
      }
    }
  }
};
