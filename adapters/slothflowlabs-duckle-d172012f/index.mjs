const ADAPTER_ID = 'slothflowlabs-duckle-d172012f';
const TOOL_LIST = 'slothflowlabs_duckle_list_components';
const TOOL_SCHEMA = 'slothflowlabs_duckle_get_component_schema';
const REF_PREFIX = `${ADAPTER_ID}@component=`;
const COMPONENT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const LIST_KEYS = ['components', 'items', 'results'];
const DEFAULT_RECALL = 20;
const MAX_RECALL = 50;
const MAX_TEXT = 600;

function upstreamError(code, message) {
  return Object.assign(new Error(message), { code });
}

function parsePayload(result) {
  if (result?.structuredContent != null) return result.structuredContent;
  const blocks = Array.isArray(result?.content) ? result.content : [];
  const text = blocks
    .filter((block) => block && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
    .trim();
  if (!text) throw upstreamError('OBJECT_INVALID_RESPONSE', '上游没有返回可解析的内容');
  try {
    return JSON.parse(text);
  } catch {
    throw upstreamError('OBJECT_INVALID_RESPONSE', '上游返回的内容不是合法 JSON');
  }
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function oneLine(value, limit) {
  return String(value).replace(/\s+/g, ' ').trim().slice(0, limit);
}

function extractItems(parsed) {
  if (Array.isArray(parsed)) return parsed;
  if (!parsed || typeof parsed !== 'object') return [];
  const key = LIST_KEYS.find((name) => Array.isArray(parsed[name]));
  if (key) return parsed[key];
  return typeof parsed.id === 'string' ? [parsed] : [];
}

function componentIdOf(item) {
  if (typeof item === 'string') return item.trim();
  if (!item || typeof item !== 'object') return '';
  return firstString(item.id, item.componentId, item.component_id);
}

function toSearchResult(item) {
  const id = componentIdOf(item);
  if (!COMPONENT_ID_RE.test(id)) return null;
  const record = item && typeof item === 'object' ? item : {};
  const label = firstString(record.label, record.name, record.title);
  const kind = firstString(record.kind, record.type, record.group);
  const summary = firstString(record.summary, record.description);
  const head = label && label !== id ? `${id} — ${label}` : id;
  const parts = [head];
  if (kind) parts.push(`类型 ${kind}`);
  if (summary) parts.push(summary);
  return {
    ref: REF_PREFIX + id,
    text: oneLine(parts.join(' | '), MAX_TEXT),
  };
}

function recallLimit(options) {
  const value = options?.recallLimit;
  if (Number.isFinite(value) && value > 0) {
    return Math.min(Math.floor(value), MAX_RECALL);
  }
  return DEFAULT_RECALL;
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

async function readComponent(id, ctx) {
  const result = await ctx.mcp.call(TOOL_SCHEMA, { componentId: id });
  if (result?.isError) {
    throw upstreamError('OBJECT_NOT_FOUND', `未找到组件 ${id}`);
  }
  const parsed = parsePayload(result);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw upstreamError('OBJECT_INVALID_RESPONSE', '上游返回的组件 Schema 不是对象');
  }
  return parsed;
}

export async function resolve(address, { signal, version }, ctx) {
  const match = /^component=([A-Za-z0-9][A-Za-z0-9._-]*)$/.exec(address);
  if (!match) throw upstreamError('OBJECT_INVALID_REF', '未知的 Duckle 组件地址');
  if (signal?.aborted) throw upstreamError('OBJECT_ABORTED', '读取已取消');
  const id = match[1];
  const parsed = await readComponent(id, ctx);
  const data = Object.prototype.hasOwnProperty.call(parsed, 'id')
    ? parsed
    : { id, ...parsed };
  return { type: 'component', data };
}

export const engine = {
  id: 'gateway.search:slothflowlabs-duckle-d172012f',
  group: 'gateway.search',
  name: 'slothflowlabs-duckle-d172012f',
  displayName: 'Duckle 组件目录',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['csv', 'salesforce', 'parquet', 'postgres'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const text = String(query ?? '').trim();
        if (!text) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'api', message: '查询不能为空' },
          };
        }
        if (options?.signal?.aborted) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'api', message: '搜索已取消' },
          };
        }
        const result = await ctx.mcp.call(TOOL_LIST, { query: text });
        if (result?.isError) throw new Error('上游组件搜索失败');
        const parsed = parsePayload(result);
        const results = extractItems(parsed)
          .map(toSearchResult)
          .filter(Boolean)
          .slice(0, recallLimit(options));
        if (options?.signal?.aborted) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'api', message: '搜索已取消' },
          };
        }
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: errorMessage(error) },
        };
      }
    },
  },
};
