const REF = /^contact=([A-Za-z0-9_-]+)$/;

function textOf(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  return parts
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join(' ')
    .trim();
}

function payloadOf(result) {
  if (result.structuredContent != null) return result.structuredContent;
  const text = textOf(result);
  if (!text) throw new Error('上游未返回联系人内容');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游返回的联系人内容无法解析');
  }
}

function upstreamError(result) {
  const message = textOf(result) || '上游读取联系人失败';
  const error = new Error(message);
  if (/unauthori[sz]ed|forbidden|invalid[\s_-]?(api[\s_-]?)?key|\b401\b|\b403\b/i.test(message)) {
    error.code = 'OBJECT_AUTH_REQUIRED';
  } else if (/not[\s_-]?found|\b404\b/i.test(message)) {
    error.code = 'OBJECT_NOT_FOUND';
  }
  return error;
}

function validateContact(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('上游返回的不是联系人对象');
  }
  return data;
}

export async function resolve(address, { signal, version }, ctx) {
  const match = REF.exec(address);
  if (!match) {
    throw Object.assign(new Error('未知地址，应为 contact=<联系人ID>'), { code: 'OBJECT_INVALID_REF' });
  }
  const result = await ctx.mcp.call('directiq_get_contact', { id: match[1] });
  if (result.isError) throw upstreamError(result);
  const data = validateContact(payloadOf(result));
  return { type: 'contact', data };
}
