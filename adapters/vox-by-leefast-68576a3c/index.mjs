const LOCALES_REF = 'locale_catalog=supported';
const BALANCE_REF = 'credit_balance=current';

function failure(message, code) {
  return Object.assign(new Error(message), { code });
}

function isAuthFailure(message) {
  return /unauthori[sz]ed|authentication|authorization|bearer|api[\s_-]*key|invalid[\s_-]*token|\btoken\b|401|403|forbidden/i.test(message);
}

function errorText(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  return parts
    .map((part) => (part && typeof part.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join('\n');
}

function mapFailure(error, authCode) {
  if (error && error.code) return error;
  const message = error instanceof Error ? error.message : String(error || '上游调用失败');
  const code = isAuthFailure(message) ? authCode : 'OBJECT_UPSTREAM_ERROR';
  return failure(message, code);
}

function asRecord(value) {
  if (Array.isArray(value)) return { items: value };
  return value && typeof value === 'object' ? value : null;
}

function parsePayload(result) {
  if (result?.structuredContent != null) {
    const record = asRecord(result.structuredContent);
    if (record) return record;
  }
  const text = errorText(result).trim();
  if (!text) throw failure('上游未返回数据', 'OBJECT_PARSE_ERROR');
  try {
    const record = asRecord(JSON.parse(text));
    if (record) return record;
  } catch {
    return { text };
  }
  return { text };
}

async function callRead(source, ctx, authCode) {
  let result;
  try {
    result = await ctx.mcp.call(source, {});
  } catch (error) {
    throw mapFailure(error, authCode);
  }
  if (result?.isError) {
    const message = errorText(result).trim() || '上游返回工具错误';
    const code = isAuthFailure(message) ? authCode : 'OBJECT_UPSTREAM_ERROR';
    throw failure(message, code);
  }
  return parsePayload(result);
}

export async function resolve(address, _options, ctx) {
  if (address === LOCALES_REF) {
    const data = await callRead('vox_leefast_supported_locales', ctx, 'OBJECT_UPSTREAM_ERROR');
    return { type: 'locale_catalog', data };
  }
  if (address === BALANCE_REF) {
    const data = await callRead('vox_leefast_credits_balance', ctx, 'OBJECT_AUTH_REQUIRED');
    return { type: 'credit_balance', data };
  }
  throw failure('未知地址', 'OBJECT_INVALID_REF');
}
