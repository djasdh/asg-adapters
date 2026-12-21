// LexGit 适配器：业务对象 law / citation，仅经 ctx.mcp.call 只读访问上游。
const ADAPTER = 'lexgit-cb46f465';

function errorWithCode(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function errorMessage(error) {
  if (typeof error === 'string') return error;
  if (error && typeof error.message === 'string' && error.message.trim()) return error.message;
  if (error === undefined || error === null) return '未知错误';
  return String(error);
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function validId(id) {
  return Boolean(id) && id.length <= 500 && !/[\s\u0000-\u001f]/.test(id);
}

function parseRef(address) {
  if (typeof address !== 'string') throw errorWithCode('OBJECT_INVALID_REF', '对象地址必须是字符串');
  let raw = address.trim();
  if (raw.startsWith(`${ADAPTER}@`)) raw = raw.slice(ADAPTER.length + 1);
  const match = /^(law|citation)=(.+)$/.exec(raw);
  const id = match ? match[2].trim() : '';
  if (!match || !validId(id)) throw errorWithCode('OBJECT_INVALID_REF', `无法解析对象地址: ${address}`);
  return { type: match[1], id };
}

function upstreamText(response) {
  if (!response || !Array.isArray(response.content)) return '';
  return response.content
    .filter((part) => part && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function mapCodeFromMessage(message) {
  if (/not[\s_-]*found|introuvable|no such|does not exist|404|unknown (?:law|citation|document)/i.test(message)) return 'OBJECT_NOT_FOUND';
  if (/auth|unauthor|forbidden|401|403|credential|token|api[ _-]?key/i.test(message)) return 'OBJECT_AUTH_REQUIRED';
  if (/invalid|malformed|bad request|400|validation/i.test(message)) return 'OBJECT_INVALID_REF';
  return 'UPSTREAM_ERROR';
}

function upstreamError(response) {
  const message = upstreamText(response) || '上游工具返回错误';
  return errorWithCode(mapCodeFromMessage(message), message);
}

function decodePayload(response) {
  if (response && response.isError) throw upstreamError(response);
  if (response && response.structuredContent !== undefined && response.structuredContent !== null) {
    return response.structuredContent;
  }
  const text = upstreamText(response);
  if (!text) return response;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function normalizeThrown(error) {
  if (error && typeof error.code === 'string' && /^(OBJECT_|UPSTREAM_)/.test(error.code)) return error;
  const message = errorMessage(error);
  return errorWithCode(mapCodeFromMessage(message), message);
}

async function callTool(ctx, tool, args) {
  try {
    return await ctx.mcp.call(tool, args);
  } catch (error) {
    throw normalizeThrown(error);
  }
}

function wrapperOf(object, type) {
  if (isPlainObject(object[type])) return object[type];
  if (isPlainObject(object.item)) return object.item;
  if (isPlainObject(object.result)) return object.result;
  if (Object.keys(object).length <= 4 && isPlainObject(object.data)) return object.data;
  return null;
}

function unwrapEntity(payload, type) {
  let current = payload;
  for (let depth = 0; depth < 2; depth += 1) {
    if (!isPlainObject(current)) return current;
    const next = wrapperOf(current, type);
    if (!next) break;
    current = next;
  }
  return current;
}

function hasAny(object, keys) {
  return keys.some((key) => object[key] !== undefined && object[key] !== null && object[key] !== '');
}

function validateLaw(data) {
  if (!isPlainObject(data)) throw errorWithCode('OBJECT_NOT_FOUND', '未找到对应的法律文本');
  if (!hasAny(data, ['id', 'law_id', 'document_id', 'official_identifier', 'upstream_id', 'eli'])) {
    throw errorWithCode('UPSTREAM_INVALID', '上游 law 响应缺少标识字段');
  }
  if (!hasAny(data, ['title', 'name', 'jurisdiction', 'document_type', 'content', 'versions', 'articles'])) {
    throw errorWithCode('UPSTREAM_INVALID', '上游 law 响应缺少业务字段');
  }
}

function validateCitation(data) {
  if (!isPlainObject(data)) throw errorWithCode('OBJECT_NOT_FOUND', '未找到对应的引用记录');
  const markerKeys = [
    'id', 'citation_id', 'relationship_type', 'type', 'from', 'from_node_id',
    'from_document_id', 'to', 'to_node_id', 'to_document_id', 'to_key', 'target', 'source',
  ];
  if (!hasAny(data, markerKeys)) {
    throw errorWithCode('UPSTREAM_INVALID', '上游 citation 响应无法识别为引用记录');
  }
}

export async function resolve(address, _options, ctx) {
  const { type, id } = parseRef(address);
  const tool = type === 'law' ? 'get_law' : 'get_citation';
  const args = type === 'law' ? { law_id: id } : { citation_id: id };
  const response = await callTool(ctx, tool, args);
  const data = unwrapEntity(decodePayload(response), type);
  if (type === 'law') validateLaw(data);
  else validateCitation(data);
  return { type, data };
}

function normalizeQuery(query) {
  return typeof query === 'string' ? query.trim() : '';
}

function limitOf(options) {
  const value = Number(options && options.recallLimit);
  if (!Number.isFinite(value) || value < 1) return 10;
  return Math.min(Math.floor(value), 100);
}

function candidates(payload) {
  if (Array.isArray(payload)) return payload;
  if (!isPlainObject(payload)) return [];
  const keys = ['results', 'items', 'laws', 'documents', 'hits', 'candidates'];
  for (const key of keys) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  if (isPlainObject(payload.data)) return candidates(payload.data);
  return [];
}

function firstString(object, keys) {
  for (const key of keys) {
    const value = object[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number') return String(value);
  }
  return null;
}

function lawIdOf(item) {
  if (!isPlainObject(item)) return null;
  return firstString(item, ['id', 'law_id', 'document_id', 'documentId', 'upstream_id']);
}

function escapeLine(value) {
  return String(value ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function lawText(item, id) {
  const parts = [];
  const title = firstString(item, ['title', 'name', 'label']);
  if (title) parts.push(escapeLine(title));
  const extra = [];
  if (item.jurisdiction) extra.push(`管辖域:${escapeLine(item.jurisdiction)}`);
  if (item.official_identifier) extra.push(`官方标识:${escapeLine(item.official_identifier)}`);
  if (item.document_type) extra.push(`类型:${escapeLine(item.document_type)}`);
  if (extra.length > 0) parts.push(extra.join(' '));
  parts.push(`可用引用:${ADAPTER}@law=${id}`);
  return escapeLine(parts.join(' — '));
}

function toResults(payload) {
  if (!Array.isArray(payload) && !isPlainObject(payload)) {
    throw errorWithCode('UPSTREAM_INVALID', '上游搜索响应不是结构化数据');
  }
  const results = [];
  for (const item of candidates(payload)) {
    const id = lawIdOf(item);
    if (!id) continue;
    results.push({ ref: `${ADAPTER}@law=${id}`, text: lawText(item, id) });
  }
  return results;
}

async function runSearch(query, options, ctx) {
  const startedAt = Date.now();
  const normalizedQuery = normalizeQuery(query);
  if (!normalizedQuery) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: { kind: 'api', message: '搜索词不能为空' },
    };
  }
  try {
    const response = await ctx.mcp.call('search_laws', {
      query: normalizedQuery,
      limit: limitOf(options),
    });
    const results = toResults(decodePayload(response));
    return { ok: true, latencyMs: Date.now() - startedAt, results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: { kind: 'api', message: errorMessage(normalizeThrown(error)) },
    };
  }
}

export const engine = {
  id: `gateway.search:${ADAPTER}`,
  group: 'gateway.search',
  name: ADAPTER,
  displayName: 'LexGit 法律搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Code civil', 'loi informatique et libertés'],
    },
  ],
  runtime: {
    kind: 'search',
    search: runSearch,
  },
};
