const ADAPTER = 'docudetect-3e147800';
const TOOL = 'read_documents';
const DOC_ID_KEYS = ['documentId', 'id'];
const TEMPLATE_ID_KEYS = ['templateId', 'id'];
const TITLE_KEYS = ['title', 'name'];
const DOC_LIST_KEYS = ['documents', 'items', 'results', 'data'];
const TEMPLATE_LIST_KEYS = ['templates', 'items', 'results', 'data'];

function tagged(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function singleLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function textField(obj, keys) {
  for (const key of keys) {
    const value = obj?.[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return '';
}

function messageOf(result) {
  const payload = result?.structuredContent;
  const nested = payload?.refusal?.message || payload?.error?.message || payload?.message;
  if (nested) return String(nested);
  if (!Array.isArray(result?.content)) return '';
  return result.content.map((part) => part?.text || '').join(' ').trim();
}

function classify(message, fallback = 'UPSTREAM_ERROR') {
  if (/authori[sz]|unauthor|oauth|sign.?in|token|401/i.test(message)) return 'OBJECT_AUTH_REQUIRED';
  if (/not.?found|404|不存在|找不到/i.test(message)) return 'OBJECT_NOT_FOUND';
  return fallback;
}

function decodePayload(result) {
  if (isRecord(result?.structuredContent)) return result.structuredContent;
  const text = Array.isArray(result?.content)
    ? result.content.map((part) => part?.text || '').join('')
    : '';
  if (!text.trim()) throw tagged('上游返回为空');
  try {
    return JSON.parse(text);
  } catch {
    throw tagged('上游返回不是有效 JSON');
  }
}

function parseResult(result) {
  if (result?.isError) {
    const message = messageOf(result) || '上游工具调用失败';
    throw tagged(message, classify(message));
  }
  const payload = decodePayload(result);
  if (payload && payload.ok === false) {
    const message = payload.refusal?.message || payload.error?.message || payload.message || '上游拒绝请求';
    throw tagged(message, classify(message));
  }
  return payload;
}

async function callTool(ctx, args, signal) {
  const result = signal
    ? await ctx.mcp.call(TOOL, args, { signal })
    : await ctx.mcp.call(TOOL, args);
  return parseResult(result);
}

function findArray(value, keys) {
  if (Array.isArray(value)) return value;
  if (!isRecord(value)) return null;
  for (const key of keys) {
    if (Array.isArray(value[key])) return value[key];
  }
  return isRecord(value.data) ? findArray(value.data, keys) : null;
}

function nestedEntity(container, keys) {
  for (const key of keys) {
    if (isRecord(container?.[key])) return container[key];
  }
  return null;
}

function pickEntity(payload, keys) {
  if (!isRecord(payload)) throw tagged('上游未返回对象');
  const direct = nestedEntity(payload, keys);
  if (direct) return direct;
  if (!isRecord(payload.data)) return payload;
  return nestedEntity(payload.data, keys) || payload.data;
}

function assertEntity(entity, idKeys, label) {
  if (!isRecord(entity) || !textField(entity, idKeys)) {
    throw tagged(`上游未返回可识别的${label}`);
  }
  return entity;
}

async function listItems(ctx, action, keys, signal) {
  const payload = await callTool(ctx, { action }, signal);
  const items = findArray(payload, keys);
  if (!items) throw tagged('上游未返回列表');
  return items;
}

function parseAddress(address) {
  const match = /^(document|template)=(id|title):([^#\s]+)$/.exec(String(address ?? ''));
  if (!match) throw tagged('未知地址', 'OBJECT_INVALID_REF');
  let value;
  try {
    value = decodeURIComponent(match[3]).trim();
  } catch {
    throw tagged('地址编码无效', 'OBJECT_INVALID_REF');
  }
  if (!value || value.length > 1024) throw tagged('地址参数无效', 'OBJECT_INVALID_REF');
  return { kind: match[1], mode: match[2], value };
}

async function findUniqueId(kind, title, ctx, signal) {
  const isTemplate = kind === 'template';
  const action = isTemplate ? 'list_templates' : 'list';
  const keys = isTemplate ? TEMPLATE_LIST_KEYS : DOC_LIST_KEYS;
  const idKeys = isTemplate ? TEMPLATE_ID_KEYS : DOC_ID_KEYS;
  const items = await listItems(ctx, action, keys, signal);
  const matches = items.filter((item) => isRecord(item) && textField(item, TITLE_KEYS) === title);
  const label = isTemplate ? '模板' : '文档';
  if (matches.length === 0) throw tagged(`未找到标题为“${title}”的${label}`, 'OBJECT_NOT_FOUND');
  if (matches.length > 1) {
    throw tagged(`标题“${title}”对应多个${label}，请使用搜索返回的 id 引用`, 'OBJECT_INVALID_REF');
  }
  const id = textField(matches[0], idKeys);
  if (!id) throw tagged(`上游${label}缺少标识`);
  return id;
}

async function entityId(parsed, ctx, signal) {
  if (parsed.mode === 'id') return parsed.value;
  return findUniqueId(parsed.kind, parsed.value, ctx, signal);
}

async function readEntity(parsed, ctx, signal) {
  const id = await entityId(parsed, ctx, signal);
  const isTemplate = parsed.kind === 'template';
  const args = isTemplate
    ? { action: 'get_template', templateId: id }
    : { action: 'get', documentId: id };
  const payload = await callTool(ctx, args, signal);
  const entity = pickEntity(payload, isTemplate ? ['template'] : ['document', 'doc']);
  const label = isTemplate ? '模板' : '文档';
  assertEntity(entity, isTemplate ? TEMPLATE_ID_KEYS : DOC_ID_KEYS, label);
  return { type: parsed.kind, data: entity };
}

export async function resolve(address, { signal } = {}, ctx) {
  const parsed = parseAddress(address);
  return readEntity(parsed, ctx, signal);
}

function normalizeQuery(query) {
  return singleLine(query).toLowerCase();
}

function limitOf(options) {
  const value = Number(options?.recallLimit);
  if (!Number.isFinite(value) || value <= 0) return 20;
  return Math.min(Math.floor(value), 50);
}

function toCandidates(items, kind, idKeys) {
  const candidates = [];
  for (const item of items) {
    if (!isRecord(item)) continue;
    const id = textField(item, idKeys);
    const title = textField(item, TITLE_KEYS);
    if (!id || !title) continue;
    candidates.push({ kind, id, title, item });
  }
  return candidates;
}

function candidateRef(candidate) {
  return `${ADAPTER}@${candidate.kind}=id:${encodeURIComponent(candidate.id)}`;
}

function candidateText(candidate) {
  const label = candidate.kind === 'template' ? '模板' : '文档';
  const base = `${label}: ${singleLine(candidate.title)}`;
  const status = textField(candidate.item, ['status', 'state']);
  return status ? `${base} [${singleLine(status)}]` : base;
}

function matchesQuery(candidate, query) {
  const haystack = [
    candidate.title,
    candidate.id,
    candidate.item.status,
    candidate.item.state,
    candidate.item.folderName,
  ].filter(Boolean).join(' ').toLowerCase();
  return query.split(/\s+/).filter(Boolean).every((token) => haystack.includes(token));
}

async function fetchTemplatesForSearch(ctx, signal) {
  try {
    return await listItems(ctx, 'list_templates', TEMPLATE_LIST_KEYS, signal);
  } catch (error) {
    if (error?.code === 'OBJECT_AUTH_REQUIRED' || signal?.aborted) throw error;
    return [];
  }
}

async function runSearch(query, options, ctx) {
  const q = normalizeQuery(query);
  if (!q) throw tagged('查询不能为空');
  const signal = options?.signal;
  const documents = await listItems(ctx, 'list', DOC_LIST_KEYS, signal);
  const templates = await fetchTemplatesForSearch(ctx, signal);
  const candidates = [
    ...toCandidates(documents, 'document', DOC_ID_KEYS),
    ...toCandidates(templates, 'template', TEMPLATE_ID_KEYS),
  ];
  return candidates
    .filter((candidate) => matchesQuery(candidate, q))
    .slice(0, limitOf(options))
    .map((candidate) => ({ ref: candidateRef(candidate), text: candidateText(candidate) }));
}

export const engine = {
  id: 'gateway.search:docudetect-3e147800',
  group: 'gateway.search',
  name: 'docudetect-3e147800',
  displayName: 'DocuDetect 文档与模板',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['Sample Listing Agreement', 'Showing Instructions', 'draft'],
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const results = await runSearch(query, options, ctx);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || '搜索失败' },
        };
      }
    },
  },
};
