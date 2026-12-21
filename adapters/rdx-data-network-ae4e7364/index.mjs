const AUTH_PATTERN = /401|402|403|unauthorized|forbidden|api[-_ ]?key|payment required|paywall|credential/i;

function errorWithCode(message, code) {
  const error = new Error(message || 'RDX 上游读取失败');
  if (code) error.code = code;
  return error;
}

function invalidRef() {
  return errorWithCode('未知的 RDX 对象地址', 'OBJECT_INVALID_REF');
}

function classify(error) {
  if (error?.code === 'OBJECT_AUTH_REQUIRED') return error;
  const message = error?.message || String(error);
  const code = AUTH_PATTERN.test(message) ? 'OBJECT_AUTH_REQUIRED' : error?.code;
  return errorWithCode(message, code);
}

function fail(result, fallback) {
  const parts = Array.isArray(result?.content)
    ? result.content.filter((part) => typeof part?.text === 'string').map((part) => part.text)
    : [];
  const detail = parts.join(' ').trim()
    || (typeof result?.structuredContent?.error === 'string' ? result.structuredContent.error : '')
    || fallback;
  throw errorWithCode(detail, AUTH_PATTERN.test(detail) ? 'OBJECT_AUTH_REQUIRED' : undefined);
}

function parsePayload(result) {
  if (result?.isError) fail(result, 'RDX 上游读取失败');
  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object' && !Array.isArray(structured)) return structured;
  const part = Array.isArray(result?.content)
    ? result.content.find((item) => item?.type === 'text' && typeof item.text === 'string')
    : undefined;
  if (!part) throw errorWithCode('RDX 上游未返回数据');
  try {
    const parsed = JSON.parse(part.text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch {}
  throw errorWithCode('RDX 上游返回的数据无法解析');
}

async function read(ctx, source, args) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    throw classify(error);
  }
  return parsePayload(result);
}

export async function resolve(address, _options, ctx) {
  if (address === 'catalog=all') {
    return {type: 'catalog', data: await read(ctx, 'rdx_catalog_free', {})};
  }
  if (address === 'crypto=pulse') {
    return {type: 'crypto', data: await read(ctx, 'rdx_crypto_pulse', {})};
  }
  throw invalidRef();
}
