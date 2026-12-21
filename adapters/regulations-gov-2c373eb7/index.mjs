const ADAPTER_ID = 'regulations-gov-2c373eb7';
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;

const TYPES = {
  regulation: {
    label: '规制案卷',
    detailTool: 'get_docket_detail',
    searchTool: 'search_dockets',
    idParam: 'docket_id',
    idKeys: ['docketId', 'docket_id'],
    allIdKeys: ['docketId', 'docket_id', 'id']
  },
  comment: {
    label: '评论',
    detailTool: 'get_comment_detail',
    searchTool: 'search_comments',
    idParam: 'comment_id',
    idKeys: ['commentId', 'comment_id'],
    allIdKeys: ['commentId', 'comment_id', 'id']
  },
  document: {
    label: '文件',
    detailTool: 'get_document_detail',
    searchTool: 'search_documents',
    idParam: 'document_id',
    idKeys: ['documentId', 'document_id'],
    allIdKeys: ['documentId', 'document_id', 'id']
  }
};

const SEARCH_ORDER = ['document', 'comment', 'regulation'];
const LIST_KEYS = ['results', 'items', 'records', 'list', 'documents', 'comments', 'dockets'];
const NESTED_KEYS = ['attributes', 'data', 'result', 'item', 'record', 'document', 'comment', 'regulation'];

const TITLE_KEYS = ['title', 'documentTitle', 'document_title', 'docketTitle', 'docket_title', 'subject', 'name'];
const KIND_KEYS = ['documentType', 'document_type', 'docketType', 'docket_type', 'type'];
const DATE_KEYS = [
  'postedDate', 'posted_date', 'lastModifiedDate', 'last_modified_date',
  'commentDeadlineEastern', 'comment_deadline_eastern', 'commentEndDateUtc', 'comment_end_date_utc'
];
const AGENCY_KEYS = ['agencyId', 'agency_id', 'agencyName', 'agency_name'];
const SNIPPET_KEYS = ['abstract', 'summary', 'description', 'snippet', 'comment', 'text', 'commentText', 'comment_text'];

function coded(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function textFromContent(result) {
  const parts = [];
  if (Array.isArray(result?.content)) {
    for (const item of result.content) {
      if (typeof item?.text === 'string' && item.text.trim()) {
        parts.push(item.text);
      }
    }
  }
  return parts.join('\n').trim();
}

function upstreamError(message) {
  const clean = String(message || '上游读取失败').replace(/\s+/g, ' ').trim().slice(0, 600);
  const error = new Error(clean || '上游读取失败');
  if (/REGULATIONS_GOV_API_KEY|api\.data\.gov|HTTP 401|HTTP 403|credential|api key|needs a free/i.test(clean)) {
    error.code = 'OBJECT_AUTH_REQUIRED';
  }
  return error;
}

function extractPayload(result) {
  if (!result) throw new Error('上游返回空结果');
  if (result.isError) throw upstreamError(textFromContent(result));
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = textFromContent(result);
  if (!text) throw new Error('上游返回空内容');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游返回了无法解析的内容');
  }
}

async function callTool(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    if (error?.code) throw error;
    throw upstreamError(error?.message || String(error));
  }
  return extractPayload(result);
}

function parseAddress(address) {
  let raw = String(address ?? '');
  const prefix = `${ADAPTER_ID}@`;
  if (raw.startsWith(prefix)) raw = raw.slice(prefix.length);
  const match = /^(regulation|comment|document)=([^=]+)$/.exec(raw);
  if (!match || !SAFE_ID.test(match[2])) {
    throw coded('OBJECT_INVALID_REF', '地址必须是 regulation=<docketId>、comment=<commentId> 或 document=<documentId>');
  }
  return {type: match[1], id: match[2]};
}

function makeRef(type, id) {
  return `${ADAPTER_ID}@${type}=${id}`;
}

function stringId(value) {
  const raw = typeof value === 'string'
    ? value.trim()
    : (typeof value === 'number' && Number.isFinite(value) ? String(value) : '');
  return raw && SAFE_ID.test(raw) ? raw : null;
}

function idFromKeys(value, keys) {
  if (!isObject(value)) return null;
  for (const key of keys) {
    const found = stringId(value[key]);
    if (found) return found;
  }
  return null;
}

function idFromWithKeys(value, keys, depth) {
  if (depth > 3 || !isObject(value)) return null;
  const direct = idFromKeys(value, keys);
  if (direct) return direct;
  for (const key of NESTED_KEYS) {
    const found = idFromWithKeys(value[key], keys, depth + 1);
    if (found) return found;
  }
  return null;
}

function idFrom(value, type) {
  return idFromWithKeys(value, TYPES[type].allIdKeys, 0);
}

function explicitIdFrom(value, type) {
  return idFromWithKeys(value, TYPES[type].idKeys, 0);
}

function addLink(links, relation, type, data) {
  if (links[relation]) return;
  const id = explicitIdFrom(data, type);
  if (!id) return;
  links[relation] = {
    ref: makeRef(type, id),
    text: TYPES[type].label
  };
}

function linksFor(type, data) {
  const links = {};
  if (type === 'document') addLink(links, 'regulation', 'regulation', data);
  if (type === 'comment') {
    addLink(links, 'document', 'document', data);
    addLink(links, 'regulation', 'regulation', data);
  }
  return links;
}

function objectResponse(type, data) {
  const links = linksFor(type, data);
  if (!Object.keys(links).length) return {type, data};
  return {type, data, links};
}

function ensureData(type, payload) {
  let value = payload;
  if (Array.isArray(value) && value.length === 1) value = value[0];
  if (!isObject(value)) throw coded('OBJECT_NOT_FOUND', `未找到${TYPES[type].label}对象`);
  return value;
}

export async function resolve(address, _options, ctx) {
  const target = parseAddress(address);
  const spec = TYPES[target.type];
  const payload = await callTool(ctx, spec.detailTool, {[spec.idParam]: target.id});
  const data = ensureData(target.type, payload);
  return objectResponse(target.type, data);
}

function findArray(root) {
  if (Array.isArray(root)) return root;
  if (!isObject(root)) return null;
  for (const key of LIST_KEYS) {
    if (Array.isArray(root[key])) return root[key];
  }
  return null;
}

function listFrom(payload) {
  const roots = [payload, payload?.data, payload?.result, payload?.response];
  for (const root of roots) {
    const found = findArray(root);
    if (found) return found;
  }
  return [];
}

function scalarText(value) {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function pickValue(obj, keys) {
  const containers = [obj, obj?.attributes, obj?.data, obj?.document, obj?.comment, obj?.docket, obj?.result];
  for (const container of containers) {
    if (!isObject(container)) continue;
    for (const key of keys) {
      const text = scalarText(container[key]);
      if (text) return text;
    }
  }
  return '';
}

function flatText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function clip(value, max) {
  const text = flatText(value);
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function summarize(type, item, id) {
  const bits = [TYPES[type].label, id];
  const title = pickValue(item, TITLE_KEYS);
  if (title) bits.push(clip(title, 180));
  const kind = pickValue(item, KIND_KEYS);
  if (kind) bits.push(clip(kind, 80));
  const date = pickValue(item, DATE_KEYS);
  if (date) bits.push(clip(date, 60));
  const agency = pickValue(item, AGENCY_KEYS);
  if (agency) bits.push(clip(agency, 80));
  const snippet = pickValue(item, SNIPPET_KEYS);
  if (snippet) bits.push(clip(snippet, 220));
  return clip(bits.join(' | '), 600) || TYPES[type].label;
}

function toCandidate(type, item) {
  const id = idFrom(item, type);
  if (!id) return null;
  return {
    ref: makeRef(type, id),
    text: summarize(type, item, id)
  };
}

async function searchType(ctx, type, query, pageSize) {
  const spec = TYPES[type];
  const payload = await callTool(ctx, spec.searchTool, {
    search_term: query,
    page_size: pageSize,
    page_number: 1
  });
  const items = listFrom(payload);
  const results = [];
  for (const item of items) {
    const candidate = toCandidate(type, item);
    if (candidate) results.push(candidate);
  }
  return results;
}

function mergeCandidates(lists, limit) {
  const out = [];
  const seen = new Set();
  const max = Math.max(0, ...lists.map(list => list.length));
  for (let index = 0; index < max; index++) {
    for (const list of lists) {
      const item = list[index];
      if (item && !seen.has(item.ref)) {
        seen.add(item.ref);
        out.push(item);
      }
    }
  }
  return out.slice(0, limit);
}

function normalizeLimit(options) {
  const raw = Number(options?.recallLimit);
  if (!Number.isFinite(raw) || raw <= 0) return 10;
  return Math.min(100, Math.max(1, Math.floor(raw)));
}

async function searchAll(ctx, query, limit) {
  const pageSize = Math.min(100, Math.max(5, limit));
  const lists = await Promise.all(
    SEARCH_ORDER.map(type => searchType(ctx, type, query, pageSize))
  );
  return mergeCandidates(lists, limit);
}

export const engine = {
  id: 'gateway.search:regulations-gov-2c373eb7',
  group: 'gateway.search',
  name: 'regulations-gov-2c373eb7',
  displayName: 'Regulations.gov 规则制定与公众评论',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'FAR cybersecurity proposed rule',
        'small business size standards comments',
        'rulemaking docket open for comment'
      ]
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
            error: {kind: 'api', message: '查询词不能为空'}
          };
        }
        const limit = normalizeLimit(options);
        const results = await searchAll(ctx, q, limit);
        return {ok: true, latencyMs: Date.now() - started, results};
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {kind: 'api', message: String(error?.message || error)}
        };
      }
    }
  }
};
