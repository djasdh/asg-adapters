const SOURCE = 'iris_start_here';

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function isAuthMessage(message) {
  return /unauthori[sz]ed|forbidden|invalid.?token|bearer|oauth|sign.?in|authenticat|401|403/i.test(message);
}

function callError(message) {
  if (isAuthMessage(message)) {
    return fail('需要完成 Kuudo 授权，或为私有部署提供有效的 Bearer 令牌', 'OBJECT_AUTH_REQUIRED');
  }
  return fail('Amazon Agent Iris 上游调用失败', 'OBJECT_UNAVAILABLE');
}

function textFrom(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  const text = blocks
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
    .trim();
  if (text) return text;
  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object') return JSON.stringify(structured);
  throw fail('上游未返回可用的工作流说明', 'OBJECT_INVALID_RESPONSE');
}

function errorText(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  return blocks
    .map((block) => (block && typeof block.text === 'string' ? block.text : ''))
    .join('\n');
}

export async function resolve(address, _options, ctx) {
  if (!/^guide=workflow$/.test(address)) {
    throw fail('未知地址，仅支持 guide=workflow', 'OBJECT_INVALID_REF');
  }
  let result;
  try {
    result = await ctx.mcp.call(SOURCE, {});
  } catch (error) {
    throw callError(String(error?.message ?? error));
  }
  if (result?.isError) {
    throw callError(errorText(result));
  }
  return { type: 'guide', data: { text: textFrom(result) } };
}
