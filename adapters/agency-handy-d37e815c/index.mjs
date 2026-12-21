const TOOL_BY_TYPE = Object.freeze({
  dashboard_digest: 'ah_dashboard_digest',
  cash_risk: 'ah_cash_risk',
  churn_risk: 'ah_client_churn_risk',
});

function readText(result) {
  const content = result?.content;
  if (!Array.isArray(content)) return '';
  let text = '';
  for (const part of content) {
    if (part?.type === 'text' && typeof part.text === 'string') {
      text += `${part.text}\n`;
    }
  }
  return text.trim();
}

function parseData(result) {
  if (result?.structuredContent !== undefined) {
    return result.structuredContent;
  }
  const text = readText(result);
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isAuthError(message) {
  return /401|403|unauthori[sz]ed|forbidden|authentication|authorization|oauth|api key|授权|登录/i.test(message);
}

function upstreamFailure(reason) {
  const detail = String(reason ?? '上游工具调用失败').slice(0, 300);
  const auth = isAuthError(detail);
  return Object.assign(
    new Error(auth ? `需要有效的 Agency Handy 授权：${detail}` : `读取失败：${detail}`),
    { code: auth ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR' },
  );
}

export async function resolve(address, _options, ctx) {
  const match = /^(dashboard_digest|cash_risk|churn_risk)=overview$/.exec(address);
  if (!match) {
    throw Object.assign(
      new Error('未知地址，仅支持 dashboard_digest=overview、cash_risk=overview、churn_risk=overview'),
      { code: 'OBJECT_INVALID_REF' },
    );
  }

  const type = match[1];
  let result;
  try {
    result = await ctx.mcp.call(TOOL_BY_TYPE[type], {});
  } catch (error) {
    throw upstreamFailure(error?.message ?? error);
  }

  if (result?.isError) {
    throw upstreamFailure(readText(result) || '上游工具返回错误');
  }

  const data = parseData(result);
  if (!isRecord(data)) {
    throw Object.assign(
      new Error('上游返回的数据不是可用的对象'),
      { code: 'OBJECT_UPSTREAM_ERROR' },
    );
  }

  return { type, data };
}
