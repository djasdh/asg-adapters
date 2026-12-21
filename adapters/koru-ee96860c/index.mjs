const ADAPTER_ID = 'koru-ee96860c';
const SEARCH_TOOL = 'search';
const READ_TOOLS = {
  document: 'get_document',
  note: 'get_note',
  file: 'get_file',
};
const TYPE_ALIASES = {
  document: 'document',
  doc: 'document',
  docs: 'document',
  note: 'note',
  notes: 'note',
  file: 'file',
  files: 'file',
  attachment: 'file',
};
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function contentText(response) {
  const blocks = Array.isArray(response?.content) ? response.content : [];
  const block = blocks.find((item) => item && item.type === 'text' && typeof item.text === 'string');
  return block ? block.text : null;
}

function responseData(response) {
  if (!response) throw fail('上游未返回内容', 'OBJECT_READ_FAILED');
  if (response.structuredContent !== undefined && response.structuredContent !== null) {
    return response.structuredContent;
  }
  const text = contentText(response);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function isAuthMessage(message) {
  return /unauthor|auth|token|oauth|login|sign in|credential|401|403/i.test(message);
}

function upstreamFailure(response, fallbackCode) {
  const message = contentText(response) || '上游调用失败';
  if (isAuthMessage(message)) {
    throw fail(message, 'OBJECT_AUTH_REQUIRED');
  }
  if (/not found|404|不存在/i.test(message)) {
    throw fail(message, 'OBJECT_NOT_FOUND');
  }
  throw fail(message, fallbackCode);
}

function unwrapObject(raw, type) {
  if (raw && typeof raw === 'object' && raw[type] && typeof raw[type] === 'object' && !Array.isArray(raw[type])) {
    return raw[type];
  }
  return raw;
}

async function readObject(type, id, ctx) {
  const tool = READ_TOOLS[type];
  const response = await ctx.mcp.call(tool, { id });
  if (!response || response.isError) {
    upstreamFailure(response, 'OBJECT_READ_FAILED');
  }
  const raw = responseData(response);
  if (raw === null || raw === undefined) {
    throw fail('上游返回无法解析的对象内容', 'OBJECT_READ_FAILED');
  }
  return { type, data: unwrapObject(raw, type) };
}

export async function resolve(address, _options, ctx) {
  const match = /^(document|file|note)=(.+)$/.exec(String(address || ''));
  if (!match || !ID_PATTERN.test(match[2])) {
    throw fail('未知地址', 'OBJECT_INVALID_REF');
  }
  return readObject(match[1], match[2], ctx);
}

function clampLimit(value) {
  const limit = Number(value);
  if (!Number.isFinite(limit) || limit <= 0) return 10;
  return Math.min(Math.floor(limit), 50);
}

function extractRows(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return null;
  for (const key of ['results', 'items', 'hits', 'documents', 'notes', 'files']) {
    if (Array.isArray(data[key])) return data[key];
  }
  return null;
}

function normalizeType(row) {
  const raw = String(row?.type ?? row?.kind ?? row?.object ?? row?.category ?? '').toLowerCase();
  return TYPE_ALIASES[raw] || null;
}

function extractId(row, type) {
  const value = row?.id ?? row?.uuid ?? row?.[`${type}_id`] ?? row?.key ?? row?.slug;
  return value === undefined || value === null ? '' : String(value);
}

function oneLine(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

function toSearchResult(row) {
  if (!row || typeof row !== 'object') return null;
  const type = normalizeType(row);
  const id = extractId(row, type);
  if (!type || !ID_PATTERN.test(id)) return null;
  const title = oneLine(row.title ?? row.name ?? row.path ?? '');
  const snippet = oneLine(row.snippet ?? row.summary ?? row.excerpt ?? row.description ?? '');
  const text = [title, snippet].filter(Boolean).join(' — ') || `${type} ${id}`;
  return { ref: `${ADAPTER_ID}@${type}=${id}`, text };
}

function searchFailure(error, startedAt) {
  return {
    ok: false,
    latencyMs: Date.now() - startedAt,
    error: { kind: 'api', message: error?.message || '搜索失败' },
  };
}

async function runSearch(query, limit, ctx) {
  const response = await ctx.mcp.call(SEARCH_TOOL, { query, limit });
  if (!response || response.isError) {
    upstreamFailure(response, 'SEARCH_FAILED');
  }
  const rows = extractRows(responseData(response));
  if (!rows) throw fail('上游搜索结果格式无法识别', 'SEARCH_FAILED');
  return rows.map(toSearchResult).filter(Boolean).slice(0, limit);
}

export const engine = {
  id: 'gateway.search:koru-ee96860c',
  group: 'gateway.search',
  name: 'koru-ee96860c',
  displayName: 'Koru 笔记、文档与文件',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['项目会议纪要', '产品需求文档', 'Koru 文件'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      try {
        const limit = clampLimit(options?.recallLimit);
        const results = await runSearch(String(query || '').trim(), limit, ctx);
        return { ok: true, latencyMs: Date.now() - startedAt, results };
      } catch (error) {
        return searchFailure(error, startedAt);
      }
    },
  },
};
