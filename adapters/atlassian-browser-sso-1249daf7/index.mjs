function failure(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function looksLikeAuth(message) {
  return /auth|login|log in|unauthori[sz]ed|forbidden|cookie|session|401|403/i.test(message);
}

function payloadText(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  return parts
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function parsePayload(result) {
  if (result?.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = payloadText(result);
  if (!text) throw failure('上游未返回认证状态内容', 'UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    return { report: text };
  }
}

function toData(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    if (Object.keys(value).length === 0) {
      throw failure('上游返回空的认证状态对象', 'UPSTREAM_ERROR');
    }
    return value;
  }
  if (Array.isArray(value)) return { items: value };
  if (value === null || value === undefined) {
    throw failure('上游返回空的认证状态', 'UPSTREAM_ERROR');
  }
  return { value };
}

export async function resolve(address, _options, ctx) {
  if (address !== 'auth=status') {
    throw failure('未知地址，仅支持 auth=status', 'OBJECT_INVALID_REF');
  }

  let result;
  try {
    result = await ctx.mcp.call('atlassian_auth_status', {});
  } catch (error) {
    const detail = String(error?.message ?? error).slice(0, 300);
    const code = looksLikeAuth(detail) ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR';
    throw failure(`读取认证状态失败：${detail}`, code);
  }

  if (result?.isError) {
    const detail = payloadText(result).slice(0, 300) || '上游工具返回错误';
    const code = looksLikeAuth(detail) ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR';
    throw failure(`读取认证状态失败：${detail}`, code);
  }

  return { type: 'auth', data: toData(parsePayload(result)) };
}
