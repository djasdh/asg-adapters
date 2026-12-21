const READ_ACTION = 'get';

function refError(message, code) {
  return Object.assign(new Error(message), { code });
}

function parseAddress(address) {
  const match = /^document=([A-Za-z0-9][A-Za-z0-9_.:-]{0,127})$/.exec(address);
  if (!match) {
    throw refError('未知地址，应为 document=<id>', 'OBJECT_INVALID_REF');
  }
  return match[1];
}

function responseText(result) {
  const first = result?.content?.find?.((part) => part?.type === 'text');
  return typeof first?.text === 'string' ? first.text : '';
}

function upstreamError(result) {
  const message = responseText(result).trim();
  if (/401|403|unauthori[sz]ed|forbidden|api key|invalid key/i.test(message)) {
    return refError('读取 InvoicePDFs 文档需要有效凭据', 'OBJECT_AUTH_REQUIRED');
  }
  if (/404|not found|no such|does not exist/i.test(message)) {
    return refError('未找到该 InvoicePDFs 文档', 'OBJECT_NOT_FOUND');
  }
  return refError(
    `InvoicePDFs 读取文档失败${message ? `: ${message.slice(0, 300)}` : ''}`,
    'OBJECT_UPSTREAM_ERROR'
  );
}

function decodeResult(result) {
  if (result?.isError) throw upstreamError(result);
  if (result?.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = responseText(result);
  if (!text) throw new Error('InvoicePDFs 返回为空');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('InvoicePDFs 返回了无法解析的内容');
  }
}

function unwrapDocument(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('InvoicePDFs 返回的文档结构无效');
  }
  for (const key of ['document', 'data', 'result']) {
    const inner = payload[key];
    if (inner && typeof inner === 'object' && !Array.isArray(inner)) {
      return normalizeDocument(inner);
    }
  }
  return normalizeDocument(payload);
}

function normalizeDocument(document) {
  if (!document || typeof document !== 'object' || Array.isArray(document)) {
    throw new Error('InvoicePDFs 返回的文档结构无效');
  }
  if (Object.keys(document).length === 0) {
    throw new Error('InvoicePDFs 返回了空文档');
  }
  if (document.id == null && document.document_id == null && document.number == null) {
    throw new Error('InvoicePDFs 返回的文档缺少标识字段');
  }
  return document;
}

export async function resolve(address, _options, ctx) {
  const id = parseAddress(address);
  const result = await ctx.mcp.call('documents_read', {
    action: READ_ACTION,
    params: { id }
  });
  const document = unwrapDocument(decodeResult(result));
  return { type: 'document', data: document };
}
