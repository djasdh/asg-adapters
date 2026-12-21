const AUTH_RE = /(auth|unauthor|forbidden|401|403|api[\s_-]?key|bearer|token)/i;

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function responseText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join('\n');
}

function upstreamFailure(result) {
  const message = responseText(result) || '知己记忆上游读取失败';
  const code = AUTH_RE.test(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR';
  return Object.assign(new Error(message), { code });
}

function resultPayload(result) {
  if (result?.isError) throw upstreamFailure(result);
  if (result?.structuredContent !== undefined && result?.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = responseText(result);
  if (!text) throw Object.assign(new Error('上游未返回内容'), { code: 'OBJECT_EMPTY' });
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export async function resolve(address, _options, ctx) {
  if (address === 'profile=me') {
    const result = await ctx.mcp.call('zhiji_profile_get', {});
    return { type: 'profile', data: resultPayload(result) };
  }

  const match = /^workspace=(.+)$/s.exec(address || '');
  if (!match) throw invalidRef('未知的知己记忆地址');

  let query;
  try {
    query = decodeURIComponent(match[1]).trim();
  } catch {
    throw invalidRef('工作区查询参数编码无效');
  }
  if (!query) throw invalidRef('工作区查询不能为空');

  const result = await ctx.mcp.call('zhiji_workspace_assemble', { query });
  return { type: 'workspace', data: resultPayload(result) };
}
