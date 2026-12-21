const SOURCE = 'nomas_da191ebb_lookup_issuer';
const REF = /^issuer=([A-Za-z][A-Za-z0-9.-]{0,9})$/;

function fail(message, code) {
  return Object.assign(new Error(message), code ? { code } : {});
}

function textOf(result) {
  if (!result || !Array.isArray(result.content)) return '';
  const part = result.content.find((item) => item && item.type === 'text');
  return part && typeof part.text === 'string' ? part.text : '';
}

function parsePayload(result) {
  const structured = result && result.structuredContent;
  if (structured && typeof structured === 'object' && !Array.isArray(structured)) return structured;

  const text = textOf(result);
  if (!text) return null;

  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }

  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  if (Array.isArray(value)) return { results: value };
  if (value !== undefined && value !== null) return { value };
  return null;
}

function classify(message) {
  const text = typeof message === 'string' ? message : '';
  if (/401|403|unauthori[sz]ed|forbidden|api[-_ ]?key|authentication/i.test(text)) {
    return fail(text || '需要 Nomas API Key', 'OBJECT_AUTH_REQUIRED');
  }
  if (/not found|no issuer|unknown ticker/i.test(text)) {
    return fail(text || '未找到该发行人', 'OBJECT_NOT_FOUND');
  }
  return fail(text || 'Nomas 上游读取失败');
}

export async function resolve(address, _options, ctx) {
  const match = REF.exec(String(address));
  if (!match) throw fail('未知地址，应为 issuer=<股票代码>', 'OBJECT_INVALID_REF');

  const ticker = match[1].toUpperCase();
  let result;
  try {
    result = await ctx.mcp.call(SOURCE, { ticker });
  } catch (error) {
    throw classify(error && error.message);
  }

  if (result && result.isError) throw classify(textOf(result));

  const data = parsePayload(result);
  if (!data) throw fail('Nomas 上游返回为空或无法解析');

  return { type: 'issuer', data };
}
