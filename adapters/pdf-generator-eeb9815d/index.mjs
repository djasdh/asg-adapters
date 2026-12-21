const READ_TOOL = 'read_operation';
const AUTH_PATTERN = /auth|sign[\s-]?in|login|unauthor|401|token|permission|forbidden|403/i;

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function errorText(result) {
  const content = result?.content;
  const textPart = Array.isArray(content)
    ? content.find((item) => typeof item?.text === 'string')
    : undefined;
  return textPart?.text || '上游只读调用失败';
}

function isErrorResult(result) {
  return !result || result.isError === true;
}

function parseTextContent(content) {
  const part = Array.isArray(content)
    ? content.find((item) => typeof item?.text === 'string')
    : undefined;
  if (!part) throw new Error('上游未返回可解析的 JSON 内容');
  try {
    return JSON.parse(part.text);
  } catch {
    throw new Error('上游返回内容不是 JSON');
  }
}

function parseToolResult(result) {
  const payload = result.structuredContent ?? parseTextContent(result.content);
  if (!isObject(payload)) throw new Error('上游返回的不是 JSON 对象');
  return payload;
}

function isAuthMessage(message) {
  return AUTH_PATTERN.test(message || '');
}

function makeError(message, forceAuth) {
  const error = new Error(message || '上游只读调用失败');
  if (forceAuth || isAuthMessage(message)) error.code = 'OBJECT_AUTH_REQUIRED';
  return error;
}

function toTemplateId(raw) {
  return /^\d+$/.test(raw) ? Number(raw) : raw;
}

async function callRead(operation, args, ctx) {
  const builders = [
    (op, input) => ({ operation: op, arguments: input }),
    (op, input) => ({ operation: op, parameters: input }),
    (op, input) => ({ operation: op, args: input }),
    (op, input) => ({ operation_id: op, arguments: input })
  ];
  let lastMessage = '上游只读调用失败';
  for (const build of builders) {
    let result;
    try {
      result = await ctx.mcp.call(READ_TOOL, build(operation, args));
    } catch (error) {
      lastMessage = error instanceof Error ? error.message : String(error);
      if (isAuthMessage(lastMessage)) throw makeError(lastMessage, true);
      continue;
    }
    if (isErrorResult(result)) {
      lastMessage = errorText(result);
      if (isAuthMessage(lastMessage)) throw makeError(lastMessage, true);
      continue;
    }
    return parseToolResult(result);
  }
  throw makeError(lastMessage, false);
}

export async function resolve(address, _options, ctx) {
  if (address === 'api=status') {
    const data = await callRead('get_status', {}, ctx);
    return { type: 'api', data };
  }

  const match = /^template=([A-Za-z0-9][A-Za-z0-9_-]*)$/.exec(address);
  if (match) {
    const templateId = toTemplateId(match[1]);
    const data = await callRead('get_template', { template_id: templateId }, ctx);
    return { type: 'template', data };
  }

  throw Object.assign(new Error('未知地址'), { code: 'OBJECT_INVALID_REF' });
}
