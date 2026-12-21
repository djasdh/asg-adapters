const ADAPTER_ID = 'verify-china-supplier-supplier-check-05a2c2e9';
const TOOL_NAME = 'verify_supplier';
// 随附材料未提供 verify_supplier 的输入 Schema；该字段名依据工具用途推定，需以实测 Schema 为准。
const QUERY_FIELD = 'company_name';
const MAX_QUERY_LENGTH = 200;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function decodeCompany(address) {
  const match = /^company=([^\r\n]+)$/.exec(address);
  if (!match) {
    throw fail('OBJECT_INVALID_REF', `地址格式应为 ${ADAPTER_ID}@company=<公司名称>`);
  }

  let query;
  try {
    query = decodeURIComponent(match[1].trim()).trim();
  } catch {
    throw fail('OBJECT_INVALID_REF', '公司名称的 URL 编码无效');
  }

  if (
    query.length < 2 ||
    query.length > MAX_QUERY_LENGTH ||
    /[\u0000-\u001f\u007f]/.test(query)
  ) {
    throw fail('OBJECT_INVALID_REF', `公司名称长度应为 2-${MAX_QUERY_LENGTH} 个字符，且不能包含控制字符`);
  }
  return query;
}

function contentText(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  return parts
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function classifyFailure(text) {
  const detail = text.slice(0, 300) || '上游返回错误';
  if (/402|payment required|x402|usdc/i.test(text)) {
    return fail('OBJECT_PAYMENT_REQUIRED', `上游要求 x402 付费：${detail}`);
  }
  if (/not found|no (?:supplier|company|record)|未找到|查无/i.test(text)) {
    return fail('OBJECT_NOT_FOUND', `未找到该公司：${detail}`);
  }
  return fail('OBJECT_UPSTREAM_ERROR', `上游核验失败：${detail}`);
}

function callFailure(error) {
  const text = String(error?.message ?? error ?? '').slice(0, 300) || '未知错误';
  if (/402|payment required|x402|usdc/i.test(text)) {
    return fail('OBJECT_PAYMENT_REQUIRED', `上游要求 x402 付费：${text}`);
  }
  return fail('OBJECT_UPSTREAM_ERROR', `调用上游失败：${text}`);
}

function parsePayload(result) {
  if (result?.structuredContent !== undefined && result?.structuredContent !== null) {
    return result.structuredContent;
  }

  const text = contentText(result);
  if (!text) {
    throw fail('OBJECT_UPSTREAM_ERROR', '上游未返回可解析的数据');
  }

  try {
    return JSON.parse(text);
  } catch {
    return { report: text };
  }
}

function ensureData(payload) {
  if (typeof payload === 'string') {
    if (payload.trim()) return { report: payload.trim() };
  } else if (Array.isArray(payload)) {
    if (payload.length > 0) return { report: payload };
  } else if (payload && typeof payload === 'object') {
    if (Object.keys(payload).length > 0) return payload;
  }
  throw fail('OBJECT_NOT_FOUND', '上游未返回有效的公司核验数据');
}

export async function resolve(address, { signal } = {}, ctx) {
  const query = decodeCompany(address);

  let result;
  try {
    result = await ctx.mcp.call(TOOL_NAME, { [QUERY_FIELD]: query }, { signal });
  } catch (error) {
    throw callFailure(error);
  }

  if (result?.isError) {
    throw classifyFailure(contentText(result));
  }

  return {
    type: 'company',
    data: ensureData(parsePayload(result)),
  };
}
