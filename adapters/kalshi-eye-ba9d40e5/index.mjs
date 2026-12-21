const REF_PATTERN = /^book=([A-Za-z0-9][A-Za-z0-9._:-]{0,127})$/;

function failure(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function resultText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .join('\n');
}

function classifyUpstreamError(message) {
  const text = String(message || '').toLowerCase();
  if (/\bkey\b|api[_ ]?key|unauthori[sz]ed|forbidden|authentication|credential|401|403|log ?in/.test(text)) {
    return failure('读取 Kalshi Eye 需要有效的 KALSHIEYE_API_KEY', 'OBJECT_AUTH_REQUIRED');
  }
  if (/not found|no such|unknown market|404/.test(text)) {
    return failure('未找到该市场', 'OBJECT_NOT_FOUND');
  }
  return failure(`读取市场失败：${message || '上游返回错误'}`, 'OBJECT_UPSTREAM_ERROR');
}

function decodeResult(result) {
  if (result?.structuredContent !== undefined) return result.structuredContent;
  const text = resultText(result).trim();
  if (!text) throw failure('上游未返回市场数据', 'OBJECT_INVALID_RESPONSE');
  try {
    return JSON.parse(text);
  } catch {
    throw failure('上游返回了无法解析的市场数据', 'OBJECT_INVALID_RESPONSE');
  }
}

export async function resolve(address, _options, ctx) {
  const match = REF_PATTERN.exec(address);
  if (!match) throw failure('地址应为 book=<市场 ticker>', 'OBJECT_INVALID_REF');

  let result;
  try {
    result = await ctx.mcp.call('kalshi_eye_get_market', { ticker: match[1] });
  } catch (error) {
    throw classifyUpstreamError(error instanceof Error ? error.message : String(error));
  }

  if (result?.isError) throw classifyUpstreamError(resultText(result));

  const data = decodeResult(result);
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw failure('上游返回的市场数据格式无效', 'OBJECT_INVALID_RESPONSE');
  }
  return { type: 'book', data };
}
