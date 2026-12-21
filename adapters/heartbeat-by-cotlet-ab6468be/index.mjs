function textOf(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  return parts.filter((p) => p?.type === 'text').map((p) => String(p.text ?? '')).join('\n');
}

function upstreamFailure(result) {
  const message = textOf(result);
  if (/COTLET_API_KEY|api key|authoriz|unauthor|401|403|credential/i.test(message)) {
    return Object.assign(new Error('需要 Cotlet API 凭据或有效授权'), { code: 'OBJECT_AUTH_REQUIRED' });
  }
  return new Error('Heartbeat 状态读取失败');
}

function readPayload(result) {
  if (result?.isError) throw upstreamFailure(result);
  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object' && !Array.isArray(structured)) return structured;
  const text = textOf(result).trim();
  if (!text) throw Object.assign(new Error('上游未返回状态数据'), { code: 'OBJECT_INVALID_RESPONSE' });
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch {
    // 上游仅返回纯文本状态时，原样保留为对象字段
  }
  return { message: text };
}

export async function resolve(address, _options, ctx) {
  if (!/^user=me$/.test(address)) {
    throw Object.assign(new Error('未知地址；仅支持当前账号 user=me'), { code: 'OBJECT_INVALID_REF' });
  }
  const result = await ctx.mcp.call('heartbeat_status', {});
  const data = readPayload(result);
  return { type: 'user', data };
}
