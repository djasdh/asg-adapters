const SOURCE = 'painspotter_get_opportunity';
const REF_PATTERN = /^product=([A-Za-z0-9][A-Za-z0-9._:-]*)$/;

function codedError(message, code) {
  return Object.assign(new Error(message), { code });
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function responseText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .join(' ')
    .trim();
}

function classify(message) {
  const text = String(message ?? '');
  if (/api[- ]?key|unauthori[sz]ed|forbidden|authentication|\b401\b|\b403\b/i.test(text)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/not found|unknown opportunity|no such|\b404\b/i.test(text)) {
    return 'OBJECT_NOT_FOUND';
  }
  return undefined;
}

function decode(result) {
  const structured = result?.structuredContent;
  if (structured != null) {
    if (!isRecord(structured)) {
      throw codedError('上游机会数据格式无效', 'OBJECT_INVALID_RESPONSE');
    }
    return structured;
  }

  const text = responseText(result);
  if (!text) {
    throw codedError('上游未返回机会数据', 'OBJECT_INVALID_RESPONSE');
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw codedError('上游机会数据不是有效 JSON', 'OBJECT_INVALID_RESPONSE');
  }
  if (!isRecord(parsed)) {
    throw codedError('上游机会数据格式无效', 'OBJECT_INVALID_RESPONSE');
  }
  return parsed;
}

export async function resolve(address, _options, ctx) {
  const match = REF_PATTERN.exec(address);
  if (!match) {
    throw codedError('未知地址，应为 product=<opportunity-id>', 'OBJECT_INVALID_REF');
  }

  let result;
  try {
    result = await ctx.mcp.call(SOURCE, { id: match[1] });
  } catch (error) {
    const message = String(error?.message ?? '上游调用异常');
    throw codedError(`读取机会失败：${message}`, classify(message) ?? 'OBJECT_UNAVAILABLE');
  }

  if (result?.isError) {
    const message = responseText(result) || '上游返回错误';
    throw codedError(`读取机会失败：${message}`, classify(message) ?? 'OBJECT_UNAVAILABLE');
  }

  return { type: 'product', data: decode(result) };
}
