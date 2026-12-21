const ADAPTER = 'dos-legal-core-vietnamese-law-75110adf';
const SOURCE = 'dos_legal_core_search';

const CITATION_FIELDS = [
  'citation',
  'document_number',
  'documentNumber',
  'so_hieu',
  'soHieu',
  'number',
  'law_number',
  'lawNumber'
];

const IDENTIFIER_FIELDS = [
  ...CITATION_FIELDS,
  'id',
  'document_id',
  'documentId',
  'slug',
  'title',
  'name'
];

const MATCH_FIELDS = [...new Set([...IDENTIFIER_FIELDS, 'name'])];

function codedError(code, message) {
  return Object.assign(new Error(message), { code });
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function stringValue(value) {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function firstField(record, fields) {
  if (!isObject(record)) return '';
  for (const field of fields) {
    const direct = stringValue(record[field]);
    if (direct) return direct;
  }
  if (isObject(record.document)) {
    for (const field of fields) {
      const nested = stringValue(record.document[field]);
      if (nested) return nested;
    }
  }
  return '';
}

function contentText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter((part) => part && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function toolFailure(result) {
  const text = contentText(result) || '上游工具调用失败';
  const lower = text.toLowerCase();
  if (/(401|403|unauthorized|forbidden|api[\s_-]?key|authentication|bearer)/.test(lower)) {
    return codedError('OBJECT_AUTH_REQUIRED', 'DOS Legal Core 需要有效的 DOS_API_KEY');
  }
  if (/(not found|404|không tìm thấy)/.test(lower)) {
    return codedError('OBJECT_NOT_FOUND', text.slice(0, 300));
  }
  return codedError('UPSTREAM_ERROR', text.slice(0, 300));
}

function parsePayload(result) {
  if (isObject(result) && isObject(result.structuredContent)) {
    return result.structuredContent;
  }
  const text = contentText(result).trim();
  if (!text) throw codedError('UPSTREAM_ERROR', '上游未返回数据');
  try {
    return JSON.parse(text);
  } catch {
    throw codedError('UPSTREAM_ERROR', '上游返回内容不是可解析的 JSON');
  }
}

function listFrom(value) {
  if (Array.isArray(value)) return value;
  if (!isObject(value)) return null;
  for (const key of ['results', 'items', 'documents', 'hits', 'laws']) {
    if (Array.isArray(value[key])) return value[key];
  }
  return null;
}

function extractItems(payload) {
  const direct = listFrom(payload);
  if (direct) return direct;
  if (isObject(payload) && isObject(payload.data)) {
    const nested = listFrom(payload.data);
    if (nested) return nested;
  }
  return [];
}

async function runSearch(query, limit, ctx) {
  const result = await ctx.mcp.call(SOURCE, { query, limit });
  if (result && result.isError) throw toolFailure(result);
  return extractItems(parsePayload(result)).filter(isObject);
}

function normalizeToken(value) {
  return String(value)
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\s\-_/.,:;]+/g, '');
}

function normalizeLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 8;
  return Math.min(20, Math.max(1, Math.trunc(number)));
}

function errorMessage(err) {
  return err && err.message ? String(err.message).slice(0, 300) : 'DOS Legal Core 调用失败';
}

function buildRef(type, key) {
  return `${ADAPTER}@${type}=${encodeURIComponent(key)}`;
}

function pickIdentifier(record) {
  return firstField(record, IDENTIFIER_FIELDS);
}

function describe(record) {
  const citation = firstField(record, CITATION_FIELDS);
  const title = firstField(record, ['title', 'name', 'document_title', 'documentTitle']);
  const snippet = firstField(record, ['snippet', 'summary', 'excerpt', 'description', 'text', 'content']);
  const text = [citation, title, snippet]
    .filter(Boolean)
    .join(' — ')
    .replace(/\s+/g, ' ')
    .trim();
  return (text || pickIdentifier(record)).slice(0, 600);
}

function toResults(items, limit) {
  const results = [];
  const seen = new Set();
  for (const item of items) {
    const key = pickIdentifier(item);
    if (!key) continue;
    const ref = buildRef('law', key);
    if (seen.has(ref)) continue;
    seen.add(ref);
    results.push({ ref, text: describe(item) || key });
    if (results.length >= limit) break;
  }
  return results;
}

function findRecord(items, query) {
  const target = normalizeToken(query);
  for (const item of items) {
    for (const field of MATCH_FIELDS) {
      if (normalizeToken(firstField(item, [field])) === target) return item;
    }
  }
  return null;
}

function decodeRef(address) {
  if (typeof address !== 'string') {
    throw codedError('OBJECT_INVALID_REF', '引用格式无效');
  }
  const match = /^(law|citation)=(.+)$/.exec(address);
  if (!match) throw codedError('OBJECT_INVALID_REF', '未知的法律引用地址');
  let value;
  try {
    value = decodeURIComponent(match[2]).trim();
  } catch {
    throw codedError('OBJECT_INVALID_REF', '引用编码无效');
  }
  if (!value) throw codedError('OBJECT_INVALID_REF', '引用内容为空');
  return { type: match[1], value };
}

function lawObject(record) {
  const citation = firstField(record, CITATION_FIELDS);
  const out = { type: 'law', data: record };
  if (citation) {
    out.links = {
      citation: {
        ref: buildRef('citation', citation),
        text: citation
      }
    };
  }
  return out;
}

function citationObject(record, requested) {
  const citation = firstField(record, CITATION_FIELDS) || requested;
  const lawKey = pickIdentifier(record);
  const out = {
    type: 'citation',
    data: {
      citation,
      document: record
    }
  };
  if (lawKey) {
    out.links = {
      law: {
        ref: buildRef('law', lawKey),
        text: citation
      }
    };
  }
  return out;
}

export async function resolve(address, { signal, version }, ctx) {
  const { type, value } = decodeRef(address);
  if (signal && signal.aborted) {
    throw codedError('UPSTREAM_ERROR', '请求已取消');
  }
  const items = await runSearch(value, 8, ctx);
  const record = findRecord(items, value);
  if (!record) {
    throw codedError('OBJECT_NOT_FOUND', '未找到与引用匹配的法律文件');
  }
  return type === 'citation' ? citationObject(record, value) : lawObject(record);
}

export const engine = {
  id: 'gateway.search:dos-legal-core-vietnamese-law-75110adf',
  group: 'gateway.search',
  name: 'dos-legal-core-vietnamese-law-75110adf',
  displayName: 'DOS Legal Core 越南法律',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        '45/2019/QH14',
        'Bộ luật Lao động 2019 thời giờ làm việc bình thường',
        'thời hiệu xử lý kỷ luật lao động'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const text = stringValue(query);
        if (!text) throw codedError('OBJECT_INVALID_REF', '查询不能为空');
        const limit = normalizeLimit(options && options.recallLimit);
        const fetchLimit = Math.min(20, Math.max(limit, 10));
        const items = await runSearch(text, fetchLimit, ctx);
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: toResults(items, limit)
        };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: 'api',
            message: errorMessage(err)
          }
        };
      }
    }
  }
};
