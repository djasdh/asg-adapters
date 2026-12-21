const ADAPTER_ID = 'matchmake-db43e87d';
const AUTH_PATTERN = /oauth|unauthor|not authorized|sign.?in|login|permission|forbidden|scope|401|403/i;

function authRequired() {
  return Object.assign(
    new Error('需要完成 MatchMake 的 OAuth 登录，并授予 matchmaker:read 权限后重试'),
    { code: 'OBJECT_AUTH_REQUIRED' }
  );
}

function invalidRef() {
  return Object.assign(new Error('未知地址；当前仅支持 profile=me'), { code: 'OBJECT_INVALID_REF' });
}

function errorText(errorResult) {
  const parts = Array.isArray(errorResult?.content)
    ? errorResult.content.filter((item) => item?.type === 'text').map((item) => item.text)
    : [];
  return parts.join(' ').trim() || errorResult?.message || '上游返回错误';
}

function parseResult(result) {
  if (result?.isError) {
    const message = errorText(result);
    if (AUTH_PATTERN.test(message)) throw authRequired();
    throw new Error(`读取个人资料失败：${message}`);
  }
  if (result?.structuredContent != null) return result.structuredContent;

  const textBlock = result?.content?.find((item) => item?.type === 'text' && typeof item.text === 'string');
  if (!textBlock) throw new Error('上游未返回可解析的个人资料');
  try {
    return JSON.parse(textBlock.text);
  } catch {
    throw new Error('上游返回的个人资料不是有效 JSON');
  }
}

export async function resolve(address, _options, ctx) {
  if (!/^profile=me$/.test(address)) throw invalidRef();

  let result;
  try {
    result = await ctx.mcp.call('get_my_profile', {});
  } catch (error) {
    if (AUTH_PATTERN.test(String(error?.message || ''))) throw authRequired();
    throw error;
  }

  const payload = parseResult(result);
  if (payload?.needs_profile === true || payload?.profile === null) {
    throw Object.assign(new Error('当前登录账号尚未创建 MatchMake 资料'), { code: 'OBJECT_NOT_FOUND' });
  }

  const profile = payload?.profile && typeof payload.profile === 'object' && !Array.isArray(payload.profile)
    ? payload.profile
    : payload;
  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) {
    throw new Error('上游返回的个人资料结构无效');
  }

  return { type: 'profile', data: profile };
}
