const ADAPTER_ID = 'gidocs-vietnamese-law-da04f5f8';
const ENGINE_ID = 'gateway.search:gidocs-vietnamese-law-da04f5f8';
const DOCUMENT_REF = /^document=(.+)$/;
const ARTICLE_REF = /^article=(.+)#([^#]+)$/;
const DOCUMENT_NUMBER = /\d{1,4}\/\d{4}\/[\p{L}][\p{L}\p{N}-]*/u;
const RESULT_ARRAY_KEYS = ['ket_qua', 'results', 'items', 'van_ban', 'documents', 'du_lieu'];
const TITLE_KEYS = ['ten', 'ten_van_ban', 'title', 'trich_yeu', 'mo_ta'];

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function textContent(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  const textPart = parts.find((part) => part && part.type === 'text' && typeof part.text === 'string');
  return textPart ? textPart.text : '';
}

function upstreamError(result) {
  const message = (textContent(result) || result?.error?.message || 'GIDocs 上游调用失败')
    .replace(/\s+/g, ' ')
    .trim();
  const lower = message.toLowerCase();
  if (/401|403|unauthori[sz]ed|forbidden|authentication|xác thực|đăng nhập/.test(lower)) {
    return fail(message, 'OBJECT_AUTH_REQUIRED');
  }
  if (/404|not found|không tìm thấy|không tồn tại/.test(lower)) {
    return fail(message, 'OBJECT_NOT_FOUND');
  }
  return fail(message);
}

function parsePayload(result) {
  if (result?.isError) throw upstreamError(result);
  const structured = result?.structuredContent;
  if (structured !== undefined && structured !== null) return structured;
  const text = textContent(result);
  if (typeof text !== 'string' || !text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function callUpstream(ctx, tool, args, signal) {
  const result = signal
    ? await ctx.mcp.call(tool, args, { signal })
    : await ctx.mcp.call(tool, args);
  return parsePayload(result);
}

function decodePart(value) {
  try {
    return decodeURIComponent(value).trim();
  } catch {
    return value.trim();
  }
}

function isValidDocumentNumber(value) {
  return Boolean(value) && !/[\s#]/.test(value);
}

async function fetchDocument(rawId, signal, ctx) {
  const soHieu = decodePart(rawId);
  if (!isValidDocumentNumber(soHieu)) {
    throw fail('无效的文书文号', 'OBJECT_INVALID_REF');
  }
  const data = await callUpstream(ctx, 'doc_van_ban', { so_hieu: soHieu }, signal);
  return { type: 'document', data };
}

async function fetchArticle(rawDocumentId, rawArticleNumber, signal, ctx) {
  const soHieu = decodePart(rawDocumentId);
  const articleText = decodePart(rawArticleNumber);
  if (!isValidDocumentNumber(soHieu) || !/^\d+$/.test(articleText)) {
    throw fail('无效的条文地址，应为 article=<文号>#<条号>', 'OBJECT_INVALID_REF');
  }
  const soDieu = Number(articleText);
  if (!Number.isSafeInteger(soDieu) || soDieu < 1) {
    throw fail('条号必须为正整数', 'OBJECT_INVALID_REF');
  }
  const data = await callUpstream(ctx, 'doc_dieu', { so_hieu: soHieu, so_dieu: soDieu }, signal);
  return {
    type: 'article',
    data,
    links: {
      document: {
        ref: `${ADAPTER_ID}@document=${soHieu}`,
        text: soHieu
      }
    }
  };
}

export async function resolve(address, { signal } = {}, ctx) {
  const documentMatch = DOCUMENT_REF.exec(address);
  if (documentMatch) return fetchDocument(documentMatch[1], signal, ctx);

  const articleMatch = ARTICLE_REF.exec(address);
  if (articleMatch) {
    return fetchArticle(articleMatch[1], articleMatch[2], signal, ctx);
  }

  throw fail('未知地址，应为 document=<文号> 或 article=<文号>#<条号>', 'OBJECT_INVALID_REF');
}

function textField(item, keys) {
  if (!item || typeof item !== 'object') return '';
  for (const key of keys) {
    const value = item[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function findItems(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];

  for (const key of RESULT_ARRAY_KEYS) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  for (const value of Object.values(payload)) {
    if (Array.isArray(value) && value.some((item) => item && typeof item === 'object')) {
      return value;
    }
  }
  return [];
}

function documentNumberOf(item) {
  const direct = textField(item, ['so_hieu', 'soHieu', 'document_number', 'ma_van_ban']);
  const directMatch = DOCUMENT_NUMBER.exec(direct);
  if (directMatch) return directMatch[0];

  if (typeof item === 'string') {
    const itemMatch = DOCUMENT_NUMBER.exec(item);
    return itemMatch ? itemMatch[0] : '';
  }
  if (!item || typeof item !== 'object') return '';

  try {
    const serializedMatch = DOCUMENT_NUMBER.exec(JSON.stringify(item));
    return serializedMatch ? serializedMatch[0] : '';
  } catch {
    return '';
  }
}

function toSearchResult(item) {
  const soHieu = documentNumberOf(item);
  if (!soHieu) return null;

  const title = typeof item === 'string' ? '' : textField(item, TITLE_KEYS);
  const suffix = title && title !== soHieu ? ` — ${title}` : '';
  return {
    ref: `${ADAPTER_ID}@document=${soHieu}`,
    text: `${soHieu}${suffix}`.replace(/\s+/g, ' ').trim()
  };
}

export const engine = {
  id: ENGINE_ID,
  group: 'gateway.search',
  name: 'gidocs-vietnamese-law',
  displayName: 'GIDocs 越南法律',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Luật Đất đai 2024', 'Nghị định 102/2024/NĐ-CP']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options = {}, ctx) {
      const started = Date.now();
      try {
        const keyword = String(query ?? '').trim();
        if (!keyword) throw fail('查询不能为空');

        const payload = await callUpstream(ctx, 'tim_van_ban', { tu_khoa: keyword }, options.signal);
        const requested = Number(options.recallLimit);
        const limit = Number.isFinite(requested) && requested >= 0 ? Math.trunc(requested) : 10;
        const results = findItems(payload)
          .map(toSearchResult)
          .filter(Boolean)
          .slice(0, limit);

        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || 'GIDocs 检索失败' }
        };
      }
    }
  }
};
