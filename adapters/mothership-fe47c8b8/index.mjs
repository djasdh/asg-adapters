const REF_PATTERN = /^shipment=([^\s]+)$/;

const ERROR_PATTERNS = [
  ['OBJECT_NOT_FOUND', /not found|no shipment|does not exist|no such shipment/i],
  ['OBJECT_AMBIGUOUS', /more than one|multiple shipments|ambiguous/i],
  ['OBJECT_AUTH_REQUIRED', /unauthori[sz]ed|forbidden|authentication|authorization|oauth|access token|sign[ -]?in|permission/i]
];

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function classifyMessage(message) {
  for (const [code, pattern] of ERROR_PATTERNS) {
    if (pattern.test(message)) return code;
  }
  return 'OBJECT_UPSTREAM_ERROR';
}

function firstText(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  return blocks
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
    .trim();
}

function upstreamMessage(result) {
  if (typeof result?.error?.message === 'string' && result.error.message) {
    return result.error.message;
  }
  return firstText(result) || '上游工具调用失败';
}

function parseObject(text) {
  const data = JSON.parse(text);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('上游 JSON 不是对象');
  }
  return data;
}

function textPayloadError(text) {
  const lower = text.toLowerCase();
  if (lower.includes('shipment not found')) {
    throw fail('OBJECT_NOT_FOUND', '未找到该货运单');
  }
  if (lower.includes('more than one')) {
    throw fail('OBJECT_AMBIGUOUS', '标识匹配到多个货运单，请改用 Mothership 参考号');
  }
  throw fail('OBJECT_INVALID_RESPONSE', '上游未返回可解析的货运单对象');
}

function parsePayload(result) {
  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object' && !Array.isArray(structured)) {
    return structured;
  }
  const text = firstText(result);
  if (!text) throw fail('OBJECT_INVALID_RESPONSE', '上游未返回货运单内容');
  try {
    return parseObject(text);
  } catch {
    return textPayloadError(text);
  }
}

function parseRef(address) {
  const match = REF_PATTERN.exec(String(address));
  if (!match) throw fail('OBJECT_INVALID_REF', '地址应为 shipment=<identifier>');
  let identifier;
  try {
    identifier = decodeURIComponent(match[1]);
  } catch {
    throw fail('OBJECT_INVALID_REF', '货运单标识不是有效的 URL 编码');
  }
  if (!identifier.trim()) throw fail('OBJECT_INVALID_REF', '货运单标识为空');
  return identifier;
}

async function callShipmentGet(identifier, ctx) {
  try {
    return await ctx.mcp.call('shipment_get', { identifier });
  } catch (error) {
    const message = typeof error?.message === 'string' && error.message
      ? error.message
      : '上游工具调用失败';
    throw fail(classifyMessage(message), message);
  }
}

export async function resolve(address, context, ctx) {
  const identifier = parseRef(address);
  const result = await callShipmentGet(identifier, ctx);
  if (result?.isError) {
    const message = upstreamMessage(result);
    throw fail(classifyMessage(message), message);
  }
  return { type: 'shipment', data: parsePayload(result) };
}
