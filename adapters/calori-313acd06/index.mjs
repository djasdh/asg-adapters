const AUTH_PATTERN = /401|auth|unauthor|token|sign[ -]?in/i;

function upstreamMessage(result) {
  const text = result?.content?.find?.((item) => item.type === 'text')?.text
    ?? result?.content?.[0]?.text;
  return typeof text === 'string' && text.trim() ? text.trim() : '上游工具返回错误';
}

function parsePayload(result) {
  if (result?.structuredContent != null) return result.structuredContent;
  const text = result?.content?.find?.((item) => item.type === 'text')?.text
    ?? result?.content?.[0]?.text;
  if (typeof text !== 'string') throw new Error('上游返回缺少数据');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游返回不是可解析的 JSON');
  }
}

export async function resolve(address, _options, ctx) {
  if (address !== 'user=me') {
    throw Object.assign(new Error('未知地址，仅支持 user=me'), { code: 'OBJECT_INVALID_REF' });
  }

  let result;
  try {
    result = await ctx.mcp.call('calori_313acd06_get_me', {});
  } catch (error) {
    if (AUTH_PATTERN.test(String(error?.message ?? ''))) {
      throw Object.assign(new Error('需要 Calori 授权'), { code: 'OBJECT_AUTH_REQUIRED' });
    }
    throw error;
  }

  if (result?.isError) {
    const message = upstreamMessage(result);
    if (AUTH_PATTERN.test(message)) {
      throw Object.assign(new Error('需要 Calori 授权'), { code: 'OBJECT_AUTH_REQUIRED' });
    }
    throw new Error(`读取 Calori 账户失败：${message}`);
  }

  const data = parsePayload(result);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('上游返回的用户数据格式不符合预期');
  }

  return { type: 'user', data };
}
