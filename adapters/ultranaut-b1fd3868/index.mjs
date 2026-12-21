const ADAPTER = 'ultranaut-b1fd3868';
const SEARCH_TOOL = 'ultranaut_search';
const FETCH_TOOL = 'ultranaut_fetch';
const TYPES = new Set(['email', 'file', 'image', 'pdf']);
const ID_KEYS = [
  'id', 'item_id', 'itemId', 'document_id', 'documentId',
  'file_id', 'fileId', 'email_id', 'emailId',
  'thread_id', 'threadId', 'message_id', 'messageId',
  'source_id', 'sourceId', 'record_id', 'recordId'
];
const TEXT_KEYS = [
  'subject', 'title', 'filename', 'file_name', 'name',
  'from', 'sender', 'date', 'snippet', 'summary',
  'preview', 'description', 'text', 'content', 'body'
];

function objectError(message, code) {
  const error = new Error(message || '读取失败');
  error.code = code;
  return error;
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object';
}

function call(ctx, name, args, signal) {
  return signal
    ? ctx.mcp.call(name, args, { signal })
    : ctx.mcp.call(name, args);
}

function textOf(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  return blocks
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function payload(result) {
  const structured = result?.structuredContent;
  if (isRecord(structured)) return structured;
  const text = textOf(result);
  if (!text) throw objectError('上游返回空内容', 'OBJECT_UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function messageOf(error) {
  const raw = error && typeof error.message === 'string'
    ? error.message
    : String(error ?? '');
  const text = raw.replace(/\s+/g, ' ').trim();
  return text.slice(0, 300) || '上游请求失败';
}

function isAuth(message) {
  return /auth|oauth|unauthor|forbidden|sign.?in|login|token|401|403/i.test(message);
}

function decodeId(raw) {
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    return '';
  }
}

function failureFromResult(result) {
  const raw = textOf(result);
  const message = raw ? raw.slice(0, 300) : '上游读取失败';
  if (/not.?found|no such|404|unknown (?:id|item)/i.test(message)) {
    return objectError(message, 'OBJECT_NOT_FOUND');
  }
  if (isAuth(message)) return objectError(message, 'OBJECT_AUTH_REQUIRED');
  return objectError(message, 'OBJECT_UPSTREAM_ERROR');
}

export async function resolve(address, { signal } = {}, ctx) {
  const match = /^(email|file|image|pdf)=([^=]+)$/.exec(String(address ?? ''));
  if (!match) throw objectError('未知地址', 'OBJECT_INVALID_REF');
  const id = decodeId(match[2]);
  if (!id) throw objectError('未知地址', 'OBJECT_INVALID_REF');

  let result;
  try {
    result = await call(ctx, FETCH_TOOL, { id }, signal);
  } catch (error) {
    const message = messageOf(error);
    throw objectError(
      message,
      isAuth(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR'
    );
  }
  if (result?.isError) throw failureFromResult(result);

  const data = payload(result);
  if (!isRecord(data)) throw objectError('上游返回格式无效', 'OBJECT_UPSTREAM_ERROR');
  return { type: match[1], data };
}

function declaredType(raw) {
  const value = String(raw ?? '').toLowerCase();
  if (!value) return '';
  if (value.includes('pdf')) return 'pdf';
  if (/image|photo/.test(value)) return 'image';
  if (/email|mail|message|thread/.test(value)) return 'email';
  if (/file|document|attachment|drive/.test(value)) return 'file';
  return '';
}

function mimeTypeOf(row) {
  const mime = String(row.mime_type ?? row.mimeType ?? '').toLowerCase();
  if (mime === 'application/pdf') return 'pdf';
  if (mime.startsWith('image/')) return 'image';
  return '';
}

function nameTypeOf(row) {
  const name = String(row.filename ?? row.file_name ?? row.name ?? '').toLowerCase();
  if (name.endsWith('.pdf')) return 'pdf';
  if (/\.(jpe?g|png|gif|webp|heic|tiff?)$/.test(name)) return 'image';
  return '';
}

function inferType(row) {
  const declared = declaredType(row.type ?? row.kind ?? row.source_type ?? row.sourceType);
  if (declared) return declared;
  const byMime = mimeTypeOf(row);
  if (byMime) return byMime;
  const byName = nameTypeOf(row);
  if (byName) return byName;
  if (row.subject) return 'email';
  if (row.filename || row.file_name) return 'file';
  return '';
}

function scalarId(value) {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function pickId(row) {
  for (const key of ID_KEYS) {
    const id = scalarId(row[key]);
    if (id) return id;
  }
  return '';
}

function cleanText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function resultText(row) {
  const parts = [];
  for (const key of TEXT_KEYS) {
    const value = cleanText(row[key]);
    if (value && !parts.includes(value)) parts.push(value);
  }
  return parts.join(' · ').slice(0, 4000);
}

function toResult(row) {
  if (!isRecord(row)) return null;
  const type = inferType(row);
  if (!TYPES.has(type)) return null;
  const id = pickId(row);
  if (!id) return null;
  const text = resultText(row);
  if (!text) return null;
  return {
    ref: `${ADAPTER}@${type}=${encodeURIComponent(id)}`,
    text
  };
}

function listFrom(data) {
  if (Array.isArray(data)) return data;
  for (const key of ['results', 'items', 'hits', 'matches', 'data']) {
    const rows = data?.[key];
    if (Array.isArray(rows)) return rows;
  }
  return [];
}

function resultLimit(options) {
  const value = Number(options?.recallLimit);
  if (!Number.isFinite(value) || value <= 0) return 10;
  return Math.min(Math.floor(value), 50);
}

function collectResults(rows, limit) {
  const results = [];
  for (const row of rows) {
    if (results.length >= limit) break;
    const item = toResult(row);
    if (item) results.push(item);
  }
  return results;
}

function searchFailure(started, message) {
  return {
    ok: false,
    latencyMs: Math.max(0, Date.now() - started),
    error: {
      kind: 'api',
      message: String(message || '上游检索失败').slice(0, 300)
    }
  };
}

export const engine = {
  id: 'gateway.search:ultranaut-b1fd3868',
  group: 'gateway.search',
  name: 'ultranaut',
  displayName: 'UltraNaut 工作记忆',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: [
      '上个月未付款的发票邮件',
      '护照扫描件 PDF',
      '项目会议合影'
    ]
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const text = String(query ?? '').trim();
      if (!text) return searchFailure(started, '查询不能为空');

      let result;
      try {
        result = await call(ctx, SEARCH_TOOL, { query: text }, options?.signal);
      } catch (error) {
        return searchFailure(started, messageOf(error));
      }
      if (result?.isError) {
        return searchFailure(started, textOf(result) || '上游检索失败');
      }

      let data;
      try {
        data = payload(result);
      } catch (error) {
        return searchFailure(started, messageOf(error));
      }

      return {
        ok: true,
        latencyMs: Math.max(0, Date.now() - started),
        results: collectResults(listFrom(data), resultLimit(options))
      };
    }
  }
};
