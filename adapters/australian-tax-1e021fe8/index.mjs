const ADAPTER_ID = 'australian-tax-1e021fe8';
const ANSWER_ID = /^[A-Za-z][A-Za-z0-9_-]*:[^\s#]+#\d+$/;
const DOCUMENT_ID = /^[A-Za-z][A-Za-z0-9_-]*:[^\s#]+$/;

function adapterError(message, code, cause) {
  const error = new Error(message);
  error.code = code;
  if (cause !== undefined) error.cause = cause;
  return error;
}

function invalidRefError() {
  return adapterError(
    '无效对象地址，应为 answer=<chunk_id> 或 document=<doc_id>',
    'OBJECT_INVALID_REF',
  );
}

function parseAddress(address) {
  const raw = typeof address === 'string' ? address : '';
  const separator = raw.indexOf('=');
  if (separator <= 0 || separator === raw.length - 1) return null;
  return {
    type: raw.slice(0, separator),
    id: raw.slice(separator + 1),
  };
}

function refFor(type, id) {
  return `${ADAPTER_ID}@${type}=${id}`;
}

function classifyObjectError(message, fallbackCode) {
  const text = String(message ?? '').toLowerCase();
  if (/(401|unauthori[sz]ed|not authenticated|authentication|sign[ -]?in|oauth|invalid token|revoked token|access denied)/.test(text)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/(not found|unknown document|unknown chunk|document not found)/.test(text)) {
    return 'OBJECT_NOT_FOUND';
  }
  if (/(lookup limit|limit reached|rate limit|too many requests|429)/.test(text)) {
    return 'OBJECT_RATE_LIMITED';
  }
  return fallbackCode;
}

function toAdapterError(error, fallbackCode) {
  if (typeof error?.code === 'string' && error.code.startsWith('OBJECT_')) return error;
  const message = error instanceof Error ? error.message : String(error ?? '上游调用失败');
  return adapterError(message, classifyObjectError(message, fallbackCode), error);
}

function firstText(response) {
  const content = Array.isArray(response?.content) ? response.content : [];
  const block = content.find(
    (item) => item?.type === 'text' && typeof item.text === 'string',
  );
  return block ? block.text : null;
}

function messageOf(value) {
  if (value && typeof value === 'object' && typeof value.message === 'string') {
    return value.message;
  }
  return null;
}

function messageOfText(text) {
  if (typeof text !== 'string') return null;
  try {
    const parsed = JSON.parse(text);
    return typeof parsed?.message === 'string' ? parsed.message : text;
  } catch {
    return text;
  }
}

function errorTextFromResult(response) {
  const structuredMessage = messageOf(response?.structuredContent);
  if (structuredMessage) return structuredMessage;
  const textMessage = messageOfText(firstText(response));
  return textMessage ?? '上游工具返回错误';
}

function parsePayload(response) {
  if (response?.structuredContent != null) return response.structuredContent;
  const text = firstText(response);
  if (!text) {
    throw adapterError('上游未返回可解析内容', 'OBJECT_UPSTREAM');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw adapterError('上游返回内容不是有效 JSON', 'OBJECT_UPSTREAM');
  }
}

async function callTool(ctx, tool, args) {
  let response;
  try {
    response = await ctx.mcp.call(tool, args);
  } catch (error) {
    throw toAdapterError(error, 'OBJECT_UPSTREAM');
  }
  if (response?.isError) {
    throw toAdapterError(
      new Error(errorTextFromResult(response)),
      'OBJECT_UPSTREAM',
    );
  }
  return parsePayload(response);
}

function hasValidDocumentId(chunk) {
  return typeof chunk.doc_id === 'string' && DOCUMENT_ID.test(chunk.doc_id);
}

function documentLink(chunk) {
  const text =
    typeof chunk.title === 'string' && chunk.title ? chunk.title : chunk.doc_id;
  return {
    ref: refFor('document', chunk.doc_id),
    text,
  };
}

async function readAnswer(chunkId, ctx) {
  const payload = await callTool(ctx, 'ato_get_chunks', {
    chunk_ids: [chunkId],
  });
  const chunks = Array.isArray(payload?.chunks) ? payload.chunks : [];
  const chunk = chunks.find((item) => item?.chunk_id === chunkId);
  if (!chunk) {
    throw adapterError(`未找到段落：${chunkId}`, 'OBJECT_NOT_FOUND');
  }
  if (!hasValidDocumentId(chunk)) {
    throw adapterError('上游段落缺少有效文档标识', 'OBJECT_UPSTREAM');
  }
  return {
    type: 'answer',
    data: chunk,
    links: {
      document: documentLink(chunk),
    },
  };
}

function isDocumentPayload(payload) {
  if (!payload || typeof payload.doc !== 'object' || payload.doc === null) {
    return false;
  }
  return typeof payload.text === 'string';
}

async function readDocument(docId, ctx) {
  const payload = await callTool(ctx, 'ato_get_doc', { doc_id: docId });
  if (!isDocumentPayload(payload)) {
    throw adapterError('上游文档响应格式异常', 'OBJECT_UPSTREAM');
  }
  return {
    type: 'document',
    data: payload,
  };
}

export async function resolve(address, options, ctx) {
  const target = parseAddress(address);
  if (!target) throw invalidRefError();
  if (target.type === 'answer') {
    if (!ANSWER_ID.test(target.id)) throw invalidRefError();
    return readAnswer(target.id, ctx);
  }
  if (target.type === 'document') {
    if (!DOCUMENT_ID.test(target.id)) throw invalidRefError();
    return readDocument(target.id, ctx);
  }
  throw invalidRefError();
}

function oneLine(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

function isNonEmptyText(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function headingText(headingPath) {
  return Array.isArray(headingPath)
    ? headingPath.filter(isNonEmptyText).join(' > ')
    : '';
}

function detailType(value) {
  return typeof value === 'string' ? value : '';
}

function detailDate(value) {
  if (typeof value !== 'string' || !value) return '';
  return `published ${value}`;
}

function detailStatus(value) {
  if (typeof value !== 'string' || !value) return '';
  return `status ${value}`;
}

function describeHit(hit) {
  const heading = headingText(hit.heading_path);
  const details = [
    detailType(hit.doc_type),
    detailDate(hit.published_at),
    detailStatus(hit.doc_status),
  ]
    .filter(Boolean)
    .join(', ');
  const parts = [hit.title, heading, details, hit.text].filter(isNonEmptyText);
  return oneLine(parts.join(' | '));
}

function toSearchResult(hit) {
  if (typeof hit?.chunk_id !== 'string') return null;
  if (!ANSWER_ID.test(hit.chunk_id)) return null;
  const text = describeHit(hit);
  return {
    ref: refFor('answer', hit.chunk_id),
    text: text || hit.chunk_id,
  };
}

function toSearchResults(payload) {
  const hits = Array.isArray(payload?.hits) ? payload.hits : [];
  return hits.map(toSearchResult).filter(Boolean);
}

function normalizeQuery(query) {
  if (typeof query !== 'string') {
    throw adapterError('query 必须是字符串', 'OBJECT_INVALID_ARGUMENT');
  }
  const value = query.trim();
  if (value.length === 0 || value.length > 2000) {
    throw adapterError('query 长度必须为 1–2000 个字符', 'OBJECT_INVALID_ARGUMENT');
  }
  return value;
}

function clampK(recallLimit) {
  const requested = Number.isInteger(recallLimit) ? recallLimit : 10;
  return Math.min(50, Math.max(1, requested));
}

function messageFrom(error) {
  return error instanceof Error ? error.message : String(error);
}

export const engine = {
  id: 'gateway.search:australian-tax-1e021fe8',
  group: 'gateway.search',
  name: 'australian-tax-1e021fe8',
  displayName: '澳大利亚税务资料',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'working from home fixed rate method',
        'TR 2021/1',
        'instant asset write-off',
      ],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const normalizedQuery = normalizeQuery(query);
        const k = clampK(options?.recallLimit);
        const payload = await callTool(ctx, 'ato_search', {
          query: normalizedQuery,
          k,
        });
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: toSearchResults(payload),
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: 'api',
            message: messageFrom(error),
          },
        };
      }
    },
  },
};
