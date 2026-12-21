const ADAPTER_ID = 'ai-leaders-community-docs-b8906d9b';
const SEARCH_TOOL = 'ai_leaders_community_docs_search_docs';
const GET_TOOL = 'ai_leaders_community_docs_get_doc';
const REF_PREFIX = `${ADAPTER_ID}@document=`;

function textOf(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((item) => item && item.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n')
    .trim();
}

function normalizeError(error) {
  const message = String(error?.message ?? error ?? '上游调用失败');
  if (error?.code) return error;
  const lower = message.toLowerCase();
  if (/unauthor|forbidden|\b401\b|\b403\b/.test(lower)) {
    return Object.assign(new Error(message), { code: 'OBJECT_AUTH_REQUIRED' });
  }
  if (/not[ _-]?found|\b404\b/.test(lower)) {
    return Object.assign(new Error(message), { code: 'OBJECT_NOT_FOUND' });
  }
  return new Error(message);
}

function parsePayload(result) {
  if (result?.isError) {
    throw normalizeError(new Error(textOf(result) || '上游工具调用失败'));
  }
  if (result?.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = textOf(result);
  if (!text) throw new Error('上游未返回内容');
  try {
    return JSON.parse(text);
  } catch {
    return { content: text };
  }
}

function extractRows(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  for (const key of ['results', 'items', 'docs', 'data']) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  return [];
}

function pickId(row) {
  if (!row || typeof row !== 'object') return null;
  for (const key of ['id', 'doc_id', 'slug', 'path', 'url']) {
    const value = row[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return null;
}

function documentText(row, id) {
  const fields = ['title', 'name', 'snippet', 'summary', 'description'];
  const parts = fields
    .map((key) => row?.[key])
    .filter((value) => typeof value === 'string' && value.trim());
  const text = parts.join(' — ').replace(/\s+/g, ' ').trim();
  return text || id;
}

async function searchDocuments(query, limit, ctx) {
  const result = await ctx.mcp.call(SEARCH_TOOL, { query });
  const rows = extractRows(parsePayload(result));
  const output = [];
  for (const row of rows) {
    const id = pickId(row);
    if (!id) continue;
    output.push({
      ref: REF_PREFIX + encodeURIComponent(id),
      text: documentText(row, id),
    });
    if (output.length >= limit) break;
  }
  return output;
}

function parseAddress(address) {
  const match = /^document=(.+)$/.exec(String(address ?? ''));
  if (!match) {
    throw Object.assign(new Error('未知的文档地址'), { code: 'OBJECT_INVALID_REF' });
  }
  let id;
  try {
    id = decodeURIComponent(match[1]);
  } catch {
    throw Object.assign(new Error('文档地址编码无效'), { code: 'OBJECT_INVALID_REF' });
  }
  if (!id.trim()) {
    throw Object.assign(new Error('文档地址缺少 id'), { code: 'OBJECT_INVALID_REF' });
  }
  return id.trim();
}

export async function resolve(address, { signal, version }, ctx) {
  const id = parseAddress(address);
  try {
    const result = await ctx.mcp.call(GET_TOOL, { id });
    const data = parsePayload(result);
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('上游文档响应不是对象');
    }
    return { type: 'document', data };
  } catch (error) {
    throw normalizeError(error);
  }
}

function normalizeLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 10;
  return Math.min(50, Math.max(1, Math.floor(number)));
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'AI Leaders 社区开发者文档',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['MCP server setup', 'REST API events', 'agent guides'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options = {}, ctx) {
      const started = Date.now();
      try {
        const text = String(query ?? '').trim();
        if (!text) {
          return { ok: true, latencyMs: Date.now() - started, results: [] };
        }
        const results = await searchDocuments(text, normalizeLimit(options.recallLimit), ctx);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: String(error?.message ?? '搜索失败') },
        };
      }
    },
  },
};
