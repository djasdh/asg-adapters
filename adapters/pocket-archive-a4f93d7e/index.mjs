const ADAPTER = 'pocket-archive-a4f93d7e';
const REF_PATTERN = /^(contract|document)=([A-Za-z0-9_.:-]+)$/;

function errorText(response) {
  try {
    const text = response.content
      .map((part) => part.text)
      .filter(Boolean)
      .join(' ');
    return text || '上游读取失败';
  } catch {
    return '上游读取失败';
  }
}

function errorCode(message) {
  if (/401|unauthor|oauth|token|forbidden|403/i.test(message)) return 'OBJECT_AUTH_REQUIRED';
  if (/404|not[ _-]?found|不存在/i.test(message)) return 'OBJECT_NOT_FOUND';
  return undefined;
}

function upstreamError(message) {
  const code = errorCode(message);
  return Object.assign(new Error(message), code ? { code } : {});
}

function parsePayload(response) {
  if (response?.isError) throw upstreamError(errorText(response));
  const structured = response?.structuredContent;
  if (structured && structured.result !== undefined) return structured.result;
  if (structured !== undefined) return structured;
  const text = response?.content?.[0]?.text;
  if (typeof text === 'string') return JSON.parse(text);
  throw new Error('上游响应缺少结构化内容');
}

async function callTool(tool, args, ctx, signal) {
  try {
    const response = await ctx.mcp.call(tool, args, { signal });
    return parsePayload(response);
  } catch (error) {
    throw upstreamError(error?.message || '上游调用失败');
  }
}

async function getDocument(documentId, ctx, signal) {
  const raw = await callTool(
    'pocket_archive_get_document',
    { document_id: documentId },
    ctx,
    signal
  );
  const document = raw?.document ?? raw;
  if (!document || typeof document !== 'object' || Array.isArray(document)) {
    throw Object.assign(new Error('文档不存在或响应无效'), { code: 'OBJECT_NOT_FOUND' });
  }
  return document;
}

function isContract(value) {
  const fields = value?.fields && typeof value.fields === 'object' ? value.fields : {};
  const type = value?.document_type ?? value?.documentType ?? value?.type ?? fields.document_type;
  return typeof type === 'string' && type.toLowerCase() === 'contract';
}

export async function resolve(address, { signal }, ctx) {
  const match = REF_PATTERN.exec(address);
  if (!match) throw Object.assign(new Error('未知地址'), { code: 'OBJECT_INVALID_REF' });
  const type = match[1];
  const documentId = match[2];
  const data = await getDocument(documentId, ctx, signal);
  if (type === 'contract' && !isContract(data)) {
    throw Object.assign(new Error('该文档不是合同类文档'), { code: 'OBJECT_NOT_FOUND' });
  }
  return { type, data };
}

function asList(raw) {
  if (Array.isArray(raw)) return raw;
  if (!raw || typeof raw !== 'object') return [];
  for (const key of ['results', 'documents', 'items', 'hits']) {
    if (Array.isArray(raw[key])) return raw[key];
  }
  return [];
}

function oneLine(parts) {
  return parts
    .filter((part) => typeof part === 'string' && part.trim())
    .join(' — ')
    .replace(/\s+/g, ' ')
    .trim();
}

function toCandidate(item) {
  const id = item?.id ?? item?.document_id ?? item?.documentId;
  if (!id) return null;
  const type = isContract(item) ? 'contract' : 'document';
  const text = oneLine([item.title, item.name, item.snippet]) || `文档 ${id}`;
  return { ref: `${ADAPTER}@${type}=${id}`, text };
}

function recallLimit(options) {
  const value = options?.recallLimit;
  return Number.isInteger(value) && value > 0 ? value : 20;
}

export const engine = {
  id: 'gateway.search:pocket-archive',
  group: 'gateway.search',
  name: 'pocket-archive',
  displayName: 'Pocket Archive',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Costco receipts', 'lease agreement', 'warranty']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const text = typeof query === 'string' ? query.trim() : '';
      if (!text) return { ok: true, latencyMs: 0, results: [] };
      try {
        const raw = await callTool(
          'pocket_archive_search_documents',
          { query: text },
          ctx,
          options?.signal
        );
        const results = asList(raw)
          .map(toCandidate)
          .filter(Boolean)
          .slice(0, recallLimit(options));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || '搜索失败' }
        };
      }
    }
  }
};
