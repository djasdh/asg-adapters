const REF_PATTERN = /^document=([A-Za-z0-9_-]+)$/;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function decodeDocument(address) {
  const match = REF_PATTERN.exec(address);
  if (!match) {
    throw fail(
      '地址应为 document=<base64url(UTF-8 文档文本)>',
      'OBJECT_INVALID_REF'
    );
  }

  const encoded = match[1];
  const text = Buffer.from(encoded, 'base64url').toString('utf8');
  if (!text || Buffer.from(text, 'utf8').toString('base64url') !== encoded) {
    throw fail('文档文本不是规范的 Base64URL 编码', 'OBJECT_INVALID_REF');
  }
  return text;
}

function contentText(result) {
  const part = result?.content?.find?.((item) => item?.type === 'text');
  return typeof part?.text === 'string' ? part.text : '';
}

function upstreamFailure(result) {
  const detail = contentText(result).trim();
  const message = detail
    ? `上游 check_law 调用失败：${detail}`
    : '上游 check_law 调用失败';
  return fail(message, 'UPSTREAM_ERROR');
}

function extractPayload(result) {
  const structured = result?.structuredContent;
  if (structured !== undefined && structured !== null) return structured;

  const raw = contentText(result);
  if (!raw) {
    throw fail('上游未返回核验内容', 'UPSTREAM_INVALID_RESPONSE');
  }

  try {
    return JSON.parse(raw);
  } catch {
    throw fail('上游核验内容不是合法 JSON', 'UPSTREAM_INVALID_RESPONSE');
  }
}

function validateReport(data) {
  if (!isRecord(data)) {
    throw fail('上游核验结果不是对象', 'UPSTREAM_INVALID_RESPONSE');
  }
  if (!isRecord(data.counts)) {
    throw fail('上游核验结果缺少 counts', 'UPSTREAM_INVALID_RESPONSE');
  }
  if (![data.laws, data.cites].every(Array.isArray)) {
    throw fail(
      '上游核验结果缺少 laws 或 cites 数组',
      'UPSTREAM_INVALID_RESPONSE'
    );
  }
  if (data.notes !== undefined && !Array.isArray(data.notes)) {
    throw fail(
      '上游核验结果中的 notes 不是数组',
      'UPSTREAM_INVALID_RESPONSE'
    );
  }
  return data;
}

export async function resolve(address, _options, ctx) {
  const text = decodeDocument(address);
  const result = await ctx.mcp.call('check_law', { text });

  if (result?.isError) throw upstreamFailure(result);

  return {
    type: 'document',
    data: validateReport(extractPayload(result)),
  };
}
