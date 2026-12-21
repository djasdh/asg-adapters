const ADAPTER = 'louvain-a73a82eb';
const AUTH_RE = /oauth|unauthori[sz]ed|not authenticated|authentication|access token|login|forbidden|\b401\b|\b403\b/i;
const NOT_FOUND_RE = /not[ -]?found|no such|does not exist|unknown (?:id|source|entity)|missing/i;
const SOURCE_KEYS = ['source', 'document', 'email', 'message', 'chat', 'item', 'data'];
const COMPANY_KEYS = ['entity', 'company', 'organization', 'organisation', 'item', 'data'];
const ITEM_KEYS = ['results', 'items', 'sources', 'documents', 'messages', 'hits', 'data'];
const ID_KEYS = ['id', 'sourceId', 'source_id', 'documentId', 'document_id', 'messageId', 'message_id', 'uuid'];
const TEXT_KEYS = ['title', 'name', 'subject', 'headline', 'snippet', 'excerpt', 'preview', 'text', 'url'];
const KINDS = [
  ['email', /email|e-mail|\bmail\b|gmail|outlook|exchange|rfc822/i],
  ['chat', /chat|slack|teams|discord|conversation|\bmessage\b|\bim\b/i],
  ['document', /doc|file|pdf|wiki|page|note|drive|slide|sheet|text|markdown/i]
];

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function errorText(error) {
  return error && typeof error.message === 'string' ? error.message : String(error ?? '');
}

function textOf(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function payloadOf(result) {
  if (result?.structuredContent != null) return result.structuredContent;
  const text = textOf(result);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function asObject(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  if (typeof value === 'string' && value.trim()) return { text: value };
  return null;
}

function unwrap(value, keys) {
  let current = value;
  for (let depth = 0; depth < 2; depth += 1) {
    if (!current || typeof current !== 'object' || Array.isArray(current)) break;
    const key = keys.find((candidate) => current[candidate] != null);
    if (!key) break;
    current = current[key];
  }
  return current;
}

async function callUpstream(tool, args, ctx, notFoundAsObjectError = false) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    const message = errorText(error);
    if (AUTH_RE.test(message)) throw fail('OBJECT_AUTH_REQUIRED', '需要在 Louvain 完成 OAuth 授权');
    throw fail('OBJECT_UPSTREAM', oneLine(message) || `${tool} 调用失败`);
  }
  if (!result?.isError) return result;
  const message = textOf(result) || `${tool} 调用失败`;
  if (AUTH_RE.test(message)) throw fail('OBJECT_AUTH_REQUIRED', '需要在 Louvain 完成 OAuth 授权');
  if (notFoundAsObjectError && NOT_FOUND_RE.test(message)) throw fail('OBJECT_NOT_FOUND', '未找到对应对象');
  throw fail('OBJECT_UPSTREAM', oneLine(message));
}

function listOf(value) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return [];
  for (const key of ITEM_KEYS) {
    if (Array.isArray(value[key])) return value[key];
  }
  return [];
}

function idOf(item) {
  for (const key of ID_KEYS) {
    const value = item[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return null;
}

function sourceTypeOf(item) {
  const raw = [item.kind, item.type, item.source_type, item.sourceType, item.mime_type, item.mimeType]
    .filter((value) => typeof value === 'string' && value.trim())
    .join(' ');
  if (!raw) return null;
  const found = KINDS.find(([, pattern]) => pattern.test(raw));
  return found ? found[0] : null;
}

function lineOf(item, type) {
  const parts = TEXT_KEYS
    .map((key) => item[key])
    .filter((value) => typeof value === 'string' && value.trim());
  const body = parts.length ? parts.join(' — ') : '匹配来源';
  return `[${type}] ${oneLine(body)}`.slice(0, 1200);
}

function toResults(data, limit) {
  const results = [];
  for (const item of listOf(data)) {
    if (!item || typeof item !== 'object') continue;
    const type = sourceTypeOf(item);
    const id = idOf(item);
    if (!type || !id) continue;
    if (results.length >= limit) break;
    results.push({
      ref: `${ADAPTER}@${type}=${encodeURIComponent(id)}`,
      text: lineOf(item, type)
    });
  }
  return results;
}

function searchError(started, message) {
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: { kind: 'api', message: oneLine(message) || 'Louvain 搜索失败' }
  };
}

export const engine = {
  id: 'gateway.search:louvain-a73a82eb',
  group: 'gateway.search',
  name: 'louvain',
  displayName: 'Louvain 企业记忆',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['上季度客户续约相关的邮件和聊天', '数据安全政策文档', '项目上线会议纪要']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      if (options?.signal?.aborted) return searchError(started, '搜索已取消');
      const q = typeof query === 'string' ? query.trim() : '';
      if (!q) return searchError(started, '查询不能为空');
      const requested = Number(options?.recallLimit);
      const limit = Number.isFinite(requested) ? Math.min(Math.max(Math.trunc(requested), 1), 50) : 10;
      try {
        const result = await ctx.mcp.call('louvain_search_sources', { query: q, limit });
        if (result?.isError) return searchError(started, textOf(result) || 'Louvain 搜索失败');
        if (options?.signal?.aborted) return searchError(started, '搜索已取消');
        const results = toResults(payloadOf(result), limit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return searchError(started, errorText(error));
      }
    }
  }
};

export async function resolve(address, { signal } = {}, ctx) {
  if (signal?.aborted) throw fail('OBJECT_ABORTED', '读取已取消');
  const match = /^(document|chat|email|company)=([^\s]+)$/.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '未知地址');
  let id;
  try {
    id = decodeURIComponent(match[2]);
  } catch {
    throw fail('OBJECT_INVALID_REF', '地址编码无效');
  }
  if (!id) throw fail('OBJECT_INVALID_REF', '缺少对象 id');
  const type = match[1];
  const isCompany = type === 'company';
  const result = isCompany
    ? await callUpstream('louvain_entity', { id }, ctx, true)
    : await callUpstream('louvain_read_source', { id }, ctx, true);
  const data = asObject(unwrap(payloadOf(result), isCompany ? COMPANY_KEYS : SOURCE_KEYS));
  if (!data) throw fail('OBJECT_NOT_FOUND', '未找到对应对象');
  return { type, data };
}
