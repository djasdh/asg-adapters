const ACCOUNT_REF = /^store=account$/;

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function isAuthMessage(message) {
  return /unauthori[sz]ed|authentication|authorization|bearer|api[ -]?key|oauth|login|sign[ -]?in|401|403|forbidden|未授权|鉴权|认证|令牌|登录/i.test(message);
}

function resultText(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  return parts
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function readPayload(result) {
  if (result.structuredContent != null) return result.structuredContent;

  const text = resultText(result);
  if (!text) {
    throw fail('上游未返回可解析的工作区概况', 'OBJECT_INVALID_RESPONSE');
  }

  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游返回的文本不是合法 JSON', 'OBJECT_INVALID_RESPONSE');
  }
}

function requireObject(data) {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw fail('上游工作区概况不是对象', 'OBJECT_INVALID_RESPONSE');
  }
  return data;
}

export async function resolve(address, _options, ctx) {
  if (!ACCOUNT_REF.test(address)) {
    throw fail('未知地址；仅支持 store=account', 'OBJECT_INVALID_REF');
  }

  let result;
  try {
    result = await ctx.mcp.call('get_account_overview', {});
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const code = isAuthMessage(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR';
    throw fail(`读取 LetsBot 工作区概况失败：${message || '上游调用异常'}`, code);
  }

  if (result?.isError) {
    const message = resultText(result) || '上游返回工具错误';
    const code = isAuthMessage(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR';
    throw fail(`读取 LetsBot 工作区概况失败：${message}`, code);
  }

  return {
    type: 'store',
    data: requireObject(readPayload(result)),
  };
}
