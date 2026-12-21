const ADAPTER_ID = 'codes-onv-onv-8cc5a489';
const UPSTREAM_TOOL = 'platform_trade_history';
const ADDRESS_PATTERN = /^history$/;

function failure(message, code) {
  return Object.assign(new Error(message), { code });
}

function resultText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((item) => item?.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n')
    .trim();
}

function asDataObject(value) {
  if (Array.isArray(value)) return { records: value };
  if (value && typeof value === 'object') return value;
  return null;
}

function parseResult(result) {
  const structured = asDataObject(result?.structuredContent);
  if (structured) return structured;

  const text = resultText(result);
  if (!text) throw failure('上游未返回交易数据', 'UPSTREAM_EMPTY');

  try {
    const parsed = asDataObject(JSON.parse(text));
    if (parsed) return parsed;
  } catch {
    return { text };
  }
  return { text };
}

function upstreamFailure(result) {
  const detail = resultText(result).slice(0, 300);
  if (/401|403|unauthor|forbidden|api.?key|鉴权|权限|credential/i.test(detail)) {
    return failure('需要有效的 ONV API Key 才能读取交易记录', 'OBJECT_AUTH_REQUIRED');
  }
  return failure(`读取交易记录失败${detail ? `：${detail}` : ''}`, 'UPSTREAM_ERROR');
}

export async function resolve(address, { signal, version }, ctx) {
  if (!ADDRESS_PATTERN.test(address)) {
    throw failure('仅支持 transaction=history', 'OBJECT_INVALID_REF');
  }

  let result;
  try {
    result = await ctx.mcp.call(UPSTREAM_TOOL, {});
  } catch (error) {
    throw failure(`调用上游失败：${error?.message || error}`, 'UPSTREAM_ERROR');
  }

  if (result?.isError) throw upstreamFailure(result);
  return { type: 'transaction', data: parseResult(result) };
}
