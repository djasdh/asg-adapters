const PLAN_ADDRESS = 'plan=status';

function invalidRef() {
  return Object.assign(new Error('未知地址，仅支持 plan=status'), {
    code: 'OBJECT_INVALID_REF',
  });
}

function upstreamError(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const message = content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim() || '上游工具返回错误';
  const authRequired = /auth|unauthor|sign.?in|login|token|api.?key/i.test(message);
  return Object.assign(new Error(message), {
    code: authRequired ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR',
  });
}

function extractData(result) {
  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object' && !Array.isArray(structured)) {
    return structured;
  }

  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();

  if (!text) {
    throw Object.assign(new Error('上游未返回方案状态'), { code: 'OBJECT_NOT_FOUND' });
  }

  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed;
    }
  } catch {
    // 非 JSON 文本按原样放入 text 字段。
  }

  return { text };
}

export async function resolve(address, { signal, version }, ctx) {
  if (address !== PLAN_ADDRESS) {
    throw invalidRef();
  }

  let result;
  try {
    result = await ctx.mcp.call('kind_reply_pro_status', {});
  } catch (error) {
    throw Object.assign(new Error(`调用上游失败：${error?.message || error}`), {
      code: 'OBJECT_UPSTREAM_ERROR',
    });
  }

  if (!result || result.isError) {
    throw upstreamError(result);
  }

  return { type: 'plan', data: extractData(result) };
}
