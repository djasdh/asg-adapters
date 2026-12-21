const ADAPTER_ID = 'kling-ai-china-267a0c59';
const TOOL_SOURCE = 'kling_ai_china_who_am_i';

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function extractText(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  const texts = [];
  for (const part of parts) {
    if (part && part.type === 'text' && typeof part.text === 'string') {
      texts.push(part.text);
    }
  }
  return texts.join('\n').trim();
}

function looksLikeAuthFailure(detail) {
  return /(unauthorized|authentication|oauth|\b401\b|授权|登录|access token)/i.test(detail);
}

function errorFromResult(result) {
  const detail = extractText(result) || '上游未返回错误详情';
  if (looksLikeAuthFailure(detail)) {
    return fail(`需要完成可灵国内版 OAuth 授权：${detail.slice(0, 200)}`, 'OBJECT_AUTH_REQUIRED');
  }
  return fail(`可灵账号读取失败：${detail.slice(0, 200)}`, 'UPSTREAM_ERROR');
}

function parsePayload(result) {
  if (result?.isError) throw errorFromResult(result);

  const structured = result?.structuredContent;
  if (isRecord(structured)) return structured;

  const text = extractText(result);
  if (!text) throw fail('可灵账号响应为空', 'UPSTREAM_ERROR');

  try {
    const parsed = JSON.parse(text);
    if (!isRecord(parsed)) throw fail('可灵账号响应不是 JSON 对象', 'UPSTREAM_ERROR');
    return parsed;
  } catch (error) {
    if (error?.code) throw error;
    throw fail('可灵账号响应不是合法 JSON', 'UPSTREAM_ERROR');
  }
}

export async function resolve(address, _options, ctx) {
  const match = /^user=self$/.exec(address);
  if (!match) {
    throw fail(`未知地址，仅支持 ${ADAPTER_ID}@user=self`, 'OBJECT_INVALID_REF');
  }

  const result = await ctx.mcp.call(TOOL_SOURCE, {});
  const data = parsePayload(result);
  return { type: 'user', data };
}
