const SOURCES = {
  pdf: 'browserless_pdf',
  screenshot: 'browserless_screenshot',
  workflow: 'browserless_workflow',
};

const MAX_REF_VALUE_LENGTH = 24000;

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function decodeArgs(address) {
  const separator = address.indexOf('=');
  if (separator <= 0) throw invalidRef('地址应形如 type=<base64url JSON 参数对象>');

  const type = address.slice(0, separator);
  if (!Object.hasOwn(SOURCES, type)) throw invalidRef(`未知对象类型: ${type}`);

  const encoded = address.slice(separator + 1);
  if (!encoded || encoded.length > MAX_REF_VALUE_LENGTH || !/^[A-Za-z0-9_-]+$/.test(encoded)) {
    throw invalidRef('对象参数不是有效的 base64url 字符串');
  }

  let args;
  try {
    args = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    throw invalidRef('对象参数解码后不是有效 JSON');
  }

  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    throw invalidRef('对象参数必须是 JSON 对象');
  }
  return { type, args };
}

function textContent(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const item = content.find((entry) => entry?.type === 'text' && typeof entry.text === 'string');
  return item ? item.text : '';
}

function toolError(message) {
  const evidence = message.toLowerCase();
  let code;
  if (/401|403|unauthor|forbidden|api.?key|token/.test(evidence)) {
    code = 'OBJECT_AUTH_REQUIRED';
  } else if (/not found|404/.test(evidence)) {
    code = 'OBJECT_NOT_FOUND';
  }
  return Object.assign(new Error(message), code ? { code } : {});
}

function readPayload(result, type) {
  if (result?.isError) {
    throw toolError(textContent(result) || 'Browserless 上游返回工具错误');
  }

  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object' && !Array.isArray(structured)) {
    return structured;
  }

  const text = textContent(result);
  if (text) {
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {
      // 非 JSON 文本按原始内容返回。
    }
  }

  return {
    type,
    content: Array.isArray(result?.content) ? result.content : [],
  };
}

export async function resolve(address, _options, ctx) {
  const { type, args } = decodeArgs(address);
  const result = await ctx.mcp.call(SOURCES[type], args);
  const data = readPayload(result, type);
  return { type, data };
}
