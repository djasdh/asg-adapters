const PREFIX = 'context7-upstash@documentation=';
const LIBRARY_ID_RE = /^\/[A-Za-z0-9._~@/-]+$/;
const ID_LABEL_RE = /library[ _-]?id["']?\s*[:=]\s*["']?(\/[A-Za-z0-9._~@/-]+)/gi;
const ID_LINE_RE = /^\s*(?:[-*]|\d+[.)])?\s*["']?(\/[A-Za-z0-9._~@/-]+)["']?\s*$/gm;

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function parseAddress(address) {
  if (typeof address !== 'string' || !address.startsWith(PREFIX)) {
    fail('OBJECT_INVALID_REF', '未知的文档地址');
  }
  const rest = address.slice(PREFIX.length);
  const split = rest.indexOf('?q=');
  if (split <= 0) fail('OBJECT_INVALID_REF', '文档地址缺少查询参数');
  const libraryId = rest.slice(0, split);
  const encodedQuery = rest.slice(split + 3);
  if (!LIBRARY_ID_RE.test(libraryId) || !encodedQuery) {
    fail('OBJECT_INVALID_REF', '文档地址格式无效');
  }
  let query;
  try {
    query = decodeURIComponent(encodedQuery);
  } catch {
    fail('OBJECT_INVALID_REF', '文档查询参数无法解码');
  }
  if (!query.trim()) fail('OBJECT_INVALID_REF', '文档查询不能为空');
  return { libraryId, query };
}

function makeRef(libraryId, query) {
  return `${PREFIX}${libraryId}?q=${encodeURIComponent(query)}`;
}

function textPart(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : '';
}

function contentBlocks(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  return blocks
    .filter((block) => block?.type === 'text')
    .map((block) => textPart(block.text))
    .filter(Boolean);
}

function structuredText(value) {
  if (value == null) return '';
  const direct = textPart(value) || textPart(value?.content);
  return direct || textPart(JSON.stringify(value));
}

function extractText(result) {
  const parts = contentBlocks(result);
  if (parts.length === 0) {
    const fallback = structuredText(result?.structuredContent);
    if (fallback) parts.push(fallback);
  }
  const text = parts.join('\n\n').trim();
  if (!text) fail('OBJECT_UPSTREAM_ERROR', '上游未返回文档内容');
  return text;
}

function errorText(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  const message = blocks
    .map((block) => textPart(block?.text))
    .filter(Boolean)
    .join(' ');
  if (message) return message;
  return textPart(structuredText(result?.structuredContent)) || '未知错误';
}

function checkResult(result, action) {
  if (!result?.isError) return;
  const message = errorText(result);
  if (/auth|unauthor|forbidden|api.?key|401|403/i.test(message)) {
    fail('OBJECT_AUTH_REQUIRED', `${action}需要凭据：${message}`);
  }
  if (/not found|no library|unknown|invalid.*(?:library|id)/i.test(message)) {
    fail('OBJECT_NOT_FOUND', `${action}未找到：${message}`);
  }
  fail('OBJECT_UPSTREAM_ERROR', `${action}失败：${message}`);
}

function collectMatches(text, pattern, ids) {
  pattern.lastIndex = 0;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    const id = match[1].replace(/[.,;:]+$/, '');
    if (id.length > 1 && !ids.includes(id)) ids.push(id);
  }
}

function extractLibraryIds(result) {
  const text = extractText(result);
  const ids = [];
  collectMatches(text, ID_LABEL_RE, ids);
  if (ids.length === 0) collectMatches(text, ID_LINE_RE, ids);
  return ids;
}

async function resolveLibraries(query, ctx) {
  const result = await ctx.mcp.call('context7_resolve_library_id', {
    libraryName: query,
    query
  });
  checkResult(result, '解析文档库');
  const ids = extractLibraryIds(result);
  if (ids.length === 0) fail('OBJECT_NOT_FOUND', '未找到匹配的文档库');
  return ids;
}

async function readDocs(libraryId, query, ctx) {
  const result = await ctx.mcp.call('context7_query_docs', {
    libraryId,
    query
  });
  checkResult(result, '读取文档');
  return extractText(result);
}

function oneLine(text) {
  return text.replace(/\s+/g, ' ').trim();
}

function errorKind(error) {
  if (error?.code === 'OBJECT_AUTH_REQUIRED') return 'auth';
  if (error?.code === 'OBJECT_NOT_FOUND') return 'not_found';
  return 'api';
}

export async function resolve(address, _options, ctx) {
  const { libraryId, query } = parseAddress(address);
  const content = await readDocs(libraryId, query, ctx);
  return {
    type: 'documentation',
    data: { libraryId, query, content }
  };
}

export const engine = {
  id: 'gateway.search:context7-upstash',
  group: 'gateway.search',
  name: 'context7-upstash',
  displayName: 'Context7 文档搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['next.js app router middleware']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = typeof query === 'string' ? query.trim() : '';
        if (!q) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'validation', message: '查询不能为空' }
          };
        }
        const requested = Number(options?.recallLimit) || 3;
        const limit = Math.min(Math.max(requested, 1), 5);
        const libraryIds = (await resolveLibraries(q, ctx)).slice(0, limit);
        const results = [];
        for (const libraryId of libraryIds) {
          const content = await readDocs(libraryId, q, ctx);
          results.push({
            ref: makeRef(libraryId, q),
            text: `${libraryId}: ${oneLine(content).slice(0, 600)}`
          });
        }
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: errorKind(error),
            message: error?.message || 'Context7 查询失败'
          }
        };
      }
    }
  }
};
