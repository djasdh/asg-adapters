const ADAPTER_ID = 'sugra-eaa8707c';
const PREFIX = `${ADAPTER_ID}@`;
const TOOL_SEARCH = 'sugra_search_endpoints';
const TOOL_DESCRIBE = 'sugra_describe_endpoint';
const TOOL_CALL = 'sugra_call_endpoint';
const OP_RE = /^[A-Za-z0-9][A-Za-z0-9_.:\/-]{0,159}$/;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function textOf(result) {
  if (!Array.isArray(result.content)) return '';
  return result.content
    .filter((item) => item && item.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n');
}

function classify(message) {
  const text = String(message || '');
  if (/missing_api_key|unusable_api_key|unauthorized|forbidden|api[ _-]?key|\b401\b|\b403\b/i.test(text)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/not found|no such|unknown operation|\b404\b|不存在/i.test(text)) {
    return 'OBJECT_NOT_FOUND';
  }
  return 'UPSTREAM_ERROR';
}

function checkPayload(payload) {
  if (isObject(payload) && typeof payload.error === 'string' && payload.error) {
    const message = payload.reason || payload.message || payload.error;
    throw fail(message, classify(message));
  }
  return payload;
}

function payloadOf(result) {
  if (!result) throw fail('上游未返回结果', 'UPSTREAM_ERROR');
  if (result.isError) {
    const message = textOf(result);
    throw fail(message || '上游工具返回错误', classify(message));
  }
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return checkPayload(result.structuredContent);
  }
  const text = textOf(result);
  if (!text) return {};
  try {
    return checkPayload(JSON.parse(text));
  } catch (error) {
    if (error && error.code) throw error;
    return { text };
  }
}

async function callTool(ctx, tool, args) {
  try {
    const result = await ctx.mcp.call(tool, args);
    return payloadOf(result);
  } catch (error) {
    if (error && typeof error.code === 'string') throw error;
    const message = error && error.message ? String(error.message) : '上游调用失败';
    throw fail(message, classify(message));
  }
}

function stripPrefix(address) {
  const text = String(address ?? '').trim();
  return text.startsWith(PREFIX) ? text.slice(PREFIX.length) : text;
}

function decodeOperation(raw) {
  let value;
  try {
    value = decodeURIComponent(raw);
  } catch {
    throw fail('operation_id 编码无效', 'OBJECT_INVALID_REF');
  }
  if (!OP_RE.test(value)) {
    throw fail('operation_id 不合法', 'OBJECT_INVALID_REF');
  }
  return value;
}

function coerce(value) {
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value)) return Number(value);
  if (value === 'true') return true;
  if (value === 'false') return false;
  return value;
}

function parseParams(query) {
  const params = {};
  if (!query) return params;
  for (const [key, value] of new URLSearchParams(query)) {
    if (key) params[key] = coerce(value);
  }
  return params;
}

async function readApi(raw, ctx) {
  const operationId = decodeOperation(raw);
  const data = await callTool(ctx, TOOL_DESCRIBE, { operation_id: operationId });
  return { type: 'api', data };
}

async function readMacroData(raw, ctx) {
  const cut = raw.indexOf('?');
  const operationRaw = cut === -1 ? raw : raw.slice(0, cut);
  const query = cut === -1 ? '' : raw.slice(cut + 1);
  const operationId = decodeOperation(operationRaw);
  const params = parseParams(query);
  const data = await callTool(ctx, TOOL_CALL, { operation_id: operationId, params });
  return {
    type: 'macro-data',
    data,
    links: {
      api: {
        ref: `${PREFIX}api=${encodeURIComponent(operationId)}`,
        text: '查看该上游操作的参数说明'
      }
    }
  };
}

export async function resolve(address, { signal, version } = {}, ctx) {
  const body = stripPrefix(address);
  if (body.startsWith('api=')) return readApi(body.slice(4), ctx);
  if (body.startsWith('macro-data=')) return readMacroData(body.slice('macro-data='.length), ctx);
  throw fail('未知地址类型', 'OBJECT_INVALID_REF');
}

function pickArray(value, depth = 0) {
  if (Array.isArray(value)) return value;
  if (depth >= 4 || !isObject(value)) return [];
  const keys = ['results', 'endpoints', 'matches', 'items', 'hits', 'tools', 'data', 'candidates', 'response'];
  for (const key of keys) {
    const candidate = value[key];
    if (Array.isArray(candidate)) return candidate;
    if (isObject(candidate)) {
      const nested = pickArray(candidate, depth + 1);
      if (nested.length) return nested;
    }
  }
  return [];
}

function firstString(object, keys) {
  for (const key of keys) {
    const value = object[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function cleanLine(text) {
  return String(text).replace(/\s+/g, ' ').trim();
}

function toCandidate(raw) {
  const item = isObject(raw) && isObject(raw.endpoint)
    ? raw.endpoint
    : isObject(raw) && isObject(raw.operation)
      ? raw.operation
      : raw;
  if (!isObject(item)) return null;
  const id = firstString(item, ['operation_id', 'operationId', 'id', 'tool_name', 'name']);
  if (!id || !OP_RE.test(id)) return null;
  const title = firstString(item, ['title', 'name', 'operation_id', 'operationId', 'id']) || id;
  const description = firstString(item, ['description', 'summary', 'snippet', 'what']) || id;
  return {
    ref: `${PREFIX}api=${encodeURIComponent(id)}`,
    text: cleanLine(`${title}：${description}（operation_id: ${id}）`)
  };
}

function resultLimit(options) {
  const value = Number(options && options.recallLimit);
  if (Number.isFinite(value) && value > 0) return Math.min(Math.floor(value), 50);
  return 10;
}

async function searchCatalog(query, options, ctx) {
  const started = Date.now();
  try {
    const text = String(query ?? '').trim();
    if (!text) {
      return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message: 'query 不能为空' } };
    }
    const payload = await callTool(ctx, TOOL_SEARCH, { query: text });
    const results = pickArray(payload)
      .map(toCandidate)
      .filter(Boolean)
      .slice(0, resultLimit(options));
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: error && error.message ? error.message : '搜索失败' }
    };
  }
}

export const engine = {
  id: 'gateway.search:sugra-eaa8707c',
  group: 'gateway.search',
  name: 'sugra-eaa8707c',
  displayName: 'Sugra 数据目录',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['latest news', 'macro country profile', 'US GDP']
    }
  ],
  runtime: {
    kind: 'search',
    search: searchCatalog
  }
};
