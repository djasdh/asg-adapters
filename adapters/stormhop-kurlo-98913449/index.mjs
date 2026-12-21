const ADAPTER_ID = 'stormhop-kurlo-98913449';
const API_REF_PREFIX = `${ADAPTER_ID}@api=`;
const COLLECTION_REF = `${ADAPTER_ID}@collection=current`;

function fail(message, code = 'UPSTREAM_ERROR') {
  throw Object.assign(new Error(message), { code });
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function contentText(result) {
  if (!Array.isArray(result?.content)) return '';
  const parts = [];
  for (const part of result.content) {
    if (typeof part?.text === 'string' && part.text.trim()) {
      parts.push(part.text.trim());
    }
  }
  return parts.join('\n').trim();
}

function parseJson(text) {
  if (typeof text !== 'string') return undefined;
  const trimmed = text.trim();
  if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    return undefined;
  }
}

function upstreamFailure(result) {
  const text = contentText(result);
  const code = /not found|no such|does not exist|unknown request|missing/i.test(text)
    ? 'OBJECT_NOT_FOUND'
    : 'UPSTREAM_ERROR';
  fail(text || 'Kurlo 上游工具调用失败', code);
}

function readToolResult(result) {
  if (!result || result.isError) upstreamFailure(result || {});
  const structured = result.structuredContent;
  const text = contentText(result);
  const parsed = parseJson(text);
  if (structured !== undefined) return { structured, text };
  if (parsed !== undefined) return { structured: parsed, text };
  return { structured: undefined, text };
}

async function callTool(ctx, name, args) {
  if (!ctx?.mcp || typeof ctx.mcp.call !== 'function') {
    fail('缺少 MCP 调用上下文', 'UPSTREAM_UNAVAILABLE');
  }
  return readToolResult(await ctx.mcp.call(name, args));
}

function isRequestId(value) {
  if (typeof value !== 'string') return false;
  const text = value.trim();
  if (!text || text.includes('://')) return false;
  if (/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/i.test(text)) return false;
  const parts = text.split('/');
  return parts.length >= 2 && parts.every(part => part.trim() !== '');
}

function displayText(id, detail) {
  const text = oneLine(detail);
  if (!text || text === id) return id;
  return text.includes(id) ? text : `${id} — ${text}`;
}

function firstString(item, keys) {
  for (const key of keys) {
    const value = item[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function objectId(item) {
  const direct = firstString(item, ['request', 'requestRef', 'path']);
  if (isRequestId(direct)) return direct;
  const collection = firstString(item, ['collection', 'collectionName', 'collectionTitle']);
  const name = firstString(item, ['name', 'requestName', 'title']);
  const combined = collection && name ? `${collection}/${name}` : '';
  return isRequestId(combined) ? combined : '';
}

function objectDetail(item) {
  const parts = [];
  for (const key of ['summary', 'label', 'text', 'description', 'name', 'title', 'method', 'url']) {
    const value = item[key];
    if (typeof value === 'string' && value.trim()) parts.push(value.trim());
  }
  return parts.join(' ');
}

function candidateFromObject(item) {
  const id = objectId(item);
  if (!id) return null;
  return { id, text: displayText(id, objectDetail(item)) };
}

function lineHead(line) {
  const cut = line.search(/\s+(?:—|–)\s+|\s+-\s+|\s+\(/);
  if (cut >= 0) return line.slice(0, cut).trim();
  const slashes = (line.match(/\//g) || []).length;
  if (slashes === 1 && !/\s+(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/i.test(line)) {
    return line.replace(/[),;:]$/, '').trim();
  }
  return line.split(/\s+/)[0].replace(/[),;:]$/, '').trim();
}

function candidateFromLine(raw) {
  const line = oneLine(raw).replace(/^[-*•]\s*/, '').replace(/^\d+[.)]\s*/, '');
  if (!line) return null;
  const id = lineHead(line);
  if (!isRequestId(id)) return null;
  return { id, text: displayText(id, line) };
}

function candidateFromString(raw) {
  const text = oneLine(raw).replace(/^[-*•]\s*/, '').replace(/^\d+[.)]\s*/, '');
  const looksLikeMethodLine = /\s+(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/i.test(text);
  if (isRequestId(text) && !looksLikeMethodLine) return { id: text, text };
  return candidateFromLine(text);
}

function extractArray(value, depth = 0) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object' || depth > 1) return undefined;
  for (const key of ['requests', 'items', 'results', 'entries', 'data']) {
    if (Array.isArray(value[key])) return value[key];
  }
  return value.data && typeof value.data === 'object'
    ? extractArray(value.data, depth + 1)
    : undefined;
}

function candidatesFromItems(items, stringsAreIds) {
  const out = [];
  const seen = new Set();
  for (const item of items) {
    let candidate = null;
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      candidate = candidateFromObject(item);
    } else if (typeof item === 'string') {
      candidate = stringsAreIds ? candidateFromString(item) : candidateFromLine(item);
    }
    if (candidate && !seen.has(candidate.id)) {
      seen.add(candidate.id);
      out.push(candidate);
    }
  }
  return out;
}

function collectCandidates(result) {
  const array = extractArray(result.structured ?? result.parsed);
  if (array !== undefined) return candidatesFromItems(array, true);
  const lines = (result.text || '')
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);
  if (!lines.length) return [];
  const out = candidatesFromItems(lines, false);
  if (!out.length) fail('无法从 Kurlo 列表结果中解析已保存请求', 'UPSTREAM_PARSE_ERROR');
  return out;
}

async function listRequests(ctx) {
  return collectCandidates(await callTool(ctx, 'kurlo_list_requests', {}));
}

function textValue(value) {
  if (typeof value === 'string') return value;
  if (value === undefined) return '';
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

async function readApi(id, ctx) {
  const result = await callTool(ctx, 'kurlo_get_request', { request: id });
  const base = result.structured;
  const links = {
    collection: {
      ref: COLLECTION_REF,
      text: '当前工作区的已保存请求集合'
    }
  };
  if (base && typeof base === 'object' && !Array.isArray(base)) {
    return {
      type: 'api',
      data: { ...base, request: id },
      links
    };
  }
  const content = result.text || textValue(base);
  if (!content) fail('Kurlo 没有返回该请求', 'OBJECT_NOT_FOUND');
  return {
    type: 'api',
    data: { request: id, content },
    links
  };
}

async function readCollection(ctx) {
  const candidates = await listRequests(ctx);
  const items = [];
  for (const candidate of candidates) {
    items.push({
      ref: `${API_REF_PREFIX}${candidate.id}`,
      text: candidate.text
    });
  }
  return { type: 'collection', data: { items } };
}

export async function resolve(address, options = {}, ctx) {
  if (options?.signal?.aborted) fail('读取已取消', 'ABORTED');
  const text = typeof address === 'string' ? address.trim() : '';
  const raw = text.startsWith(`${ADAPTER_ID}@`) ? text.slice(ADAPTER_ID.length + 1) : text;
  if (!raw) fail('未知对象地址', 'OBJECT_INVALID_REF');
  if (raw === 'collection=current') return readCollection(ctx);
  const match = /^api=(.+)$/.exec(raw);
  if (!match) fail('未知对象地址', 'OBJECT_INVALID_REF');
  const id = match[1].trim();
  if (!isRequestId(id)) fail('无效的 API 请求地址', 'OBJECT_INVALID_REF');
  return readApi(id, ctx);
}

function selectResults(candidates, query, limit) {
  const needle = oneLine(query).toLowerCase();
  const results = [];
  for (const candidate of candidates) {
    const haystack = `${candidate.id} ${candidate.text}`.toLowerCase();
    if (needle && !haystack.includes(needle)) continue;
    results.push({
      ref: `${API_REF_PREFIX}${candidate.id}`,
      text: candidate.text
    });
    if (results.length >= limit) break;
  }
  return results;
}

function recallLimit(options) {
  const value = Number(options?.recallLimit);
  if (!Number.isFinite(value) || value <= 0) return 10;
  return Math.min(Math.floor(value), 100);
}

export const engine = {
  id: 'gateway.search:stormhop-kurlo-98913449',
  group: 'gateway.search',
  name: 'stormhop-kurlo-98913449',
  displayName: 'Kurlo 已保存 API 请求',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['orders']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options = {}, ctx) {
      const started = Date.now();
      try {
        if (options?.signal?.aborted) fail('搜索已取消', 'ABORTED');
        const candidates = await listRequests(ctx);
        const results = selectResults(candidates, query, recallLimit(options));
        return {
          ok: true,
          latencyMs: Math.max(0, Date.now() - started),
          results
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Math.max(0, Date.now() - started),
          error: {
            kind: 'api',
            message: messageOf(error)
          }
        };
      }
    }
  }
};
