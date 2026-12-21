const ADAPTER_ID = 'llmtomd-d7a6abfe';
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const ADDRESS_RE = /^document=([A-Za-z0-9][A-Za-z0-9._:-]{0,127})$/;
const AUTH_RE = /(unauthor|forbidden|oauth|sign.?in|log.?in|token|401|403|auth)/i;
const NOT_FOUND_RE = /(not.?found|no such|404|不存在)/i;

function errorWithCode(message, code) {
  return Object.assign(new Error(message), { code });
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function firstString(record, keys) {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.length > 0) return value;
  }
  return undefined;
}

function pickId(record) {
  const keys = ['document_id', 'documentId', 'id', 'doc_id', 'docId'];
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.length > 0) return value;
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return undefined;
}

function extractText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join('\n');
}

function upstreamErrorText(result) {
  const text = extractText(result);
  if (text) return text;
  try {
    return JSON.stringify(result?.structuredContent ?? result?.error ?? result ?? '上游错误');
  } catch {
    return '上游错误';
  }
}

function classifyMessage(message) {
  if (AUTH_RE.test(message)) {
    return errorWithCode(`需要登录 LLMtoMD 并完成 OAuth 授权：${message.slice(0, 240)}`, 'OBJECT_AUTH_REQUIRED');
  }
  if (NOT_FOUND_RE.test(message)) {
    return errorWithCode(`LLMtoMD 中未找到对应文档：${message.slice(0, 240)}`, 'OBJECT_NOT_FOUND');
  }
  return new Error(`LLMtoMD 上游读取失败：${message.slice(0, 240)}`);
}

function normalizeThrown(error) {
  if (error?.code === 'OBJECT_AUTH_REQUIRED' || error?.code === 'OBJECT_NOT_FOUND') return error;
  const message = error?.message || String(error);
  const classified = classifyMessage(message);
  return classified.code ? classified : error instanceof Error ? error : new Error(message);
}

function parseResult(result) {
  const structured = result?.structuredContent;
  if (Array.isArray(structured) || (isRecord(structured) && Object.keys(structured).length > 0)) {
    return structured;
  }
  const text = extractText(result);
  if (!text) throw new Error('LLMtoMD 上游返回空结果');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function callTool(ctx, name, args) {
  let result;
  try {
    result = await ctx.mcp.call(name, args);
  } catch (error) {
    throw normalizeThrown(error);
  }
  if (result?.isError) throw classifyMessage(upstreamErrorText(result));
  return parseResult(result);
}

function unwrapDocument(value) {
  let current = value;
  for (let depth = 0; depth < 2 && isRecord(current); depth += 1) {
    if (isRecord(current.document)) {
      current = current.document;
      continue;
    }
    if (isRecord(current.data) && !pickId(current)) {
      current = current.data;
      continue;
    }
    break;
  }
  return current;
}

function asDocument(value, requestedId) {
  const raw = unwrapDocument(value);
  if (typeof raw === 'string') return { id: requestedId, markdown: raw };
  if (!isRecord(raw)) throw new Error('LLMtoMD 返回的文档格式无法识别');
  const actualId = pickId(raw) || requestedId;
  const markdown = firstString(raw, ['markdown', 'content', 'text', 'body']);
  const document = { ...raw, id: actualId };
  if (markdown !== undefined && raw.markdown === undefined) document.markdown = markdown;
  return document;
}

export async function resolve(address, _options, ctx) {
  const match = ADDRESS_RE.exec(String(address ?? ''));
  if (!match) throw errorWithCode('未知的文档地址', 'OBJECT_INVALID_REF');
  const id = match[1];
  const payload = await callTool(ctx, 'get_document', { document_id: id });
  return { type: 'document', data: asDocument(payload, id) };
}

function extractItems(payload) {
  if (Array.isArray(payload)) return payload;
  if (!isRecord(payload)) return [];
  for (const key of ['results', 'documents', 'items', 'matches', 'data']) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  return [];
}

function cleanLine(value) {
  return value.replace(/\s+/g, ' ').trim();
}

function normalizeSearchItem(item) {
  if (!isRecord(item)) return null;
  const id = pickId(item);
  if (!id || !ID_RE.test(id)) return null;
  const title = firstString(item, ['title', 'name', 'filename', 'file_name']) || '文档';
  const snippet = firstString(item, ['snippet', 'excerpt', 'content', 'text', 'markdown', 'summary']) || '';
  const text = cleanLine(snippet ? `${title}：${snippet}` : title).slice(0, 600);
  return { ref: `${ADAPTER_ID}@document=${id}`, text };
}

function clampLimit(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return 10;
  return Math.min(Math.max(Math.floor(parsed), 1), 50);
}

export const engine = {
  id: 'gateway.search:llmtomd-d7a6abfe',
  group: 'gateway.search',
  name: 'llmtomd',
  displayName: 'LLMtoMD 文档搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['项目上线检查清单', '季度会议纪要中的行动项', 'RAG 架构调研笔记']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const question = typeof query === 'string' ? query.trim() : '';
      if (!question) {
        return { ok: false, latencyMs: 0, error: { kind: 'api', message: '查询不能为空' } };
      }
      try {
        const payload = await callTool(ctx, 'search_documents', {
          query: question,
          limit: clampLimit(options?.recallLimit)
        });
        const results = extractItems(payload).map(normalizeSearchItem).filter(Boolean);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || 'LLMtoMD 文档搜索失败' }
        };
      }
    }
  }
};
