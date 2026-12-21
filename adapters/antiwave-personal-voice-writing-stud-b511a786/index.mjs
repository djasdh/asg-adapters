function fail(message, code) {
  return Object.assign(new Error(message), {code});
}

function resultText(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  return parts
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function translateUpstreamError(error) {
  const message = typeof error === 'string'
    ? error
    : (error?.message || 'AntiWave 上游读取失败');
  const authRequired = /401|403|unauthori[sz]ed|forbidden|invalid token|token expired|missing token/i.test(message);
  return fail(message, authRequired ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR');
}

function parsePayload(result) {
  if (result?.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = resultText(result);
  if (!text) {
    throw fail('AntiWave 上游未返回可用数据', 'OBJECT_INVALID_RESPONSE');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw fail('AntiWave 上游返回了无法解析的数据', 'OBJECT_INVALID_RESPONSE');
  }
}

async function callTool(ctx, source, args) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    throw translateUpstreamError(error);
  }
  if (result?.isError) {
    throw translateUpstreamError(resultText(result) || 'AntiWave 上游工具返回错误');
  }
  return parsePayload(result);
}

function requireObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw fail(`${label}响应不是对象`, 'OBJECT_INVALID_RESPONSE');
  }
  return value;
}

async function readAccount(ctx) {
  const value = await callTool(ctx, 'antiwave_personal_voice_account_status', {});
  return requireObject(value, '账号概览');
}

async function readRecent(ctx) {
  const value = await callTool(ctx, 'antiwave_personal_voice_get_content_item', {});
  if (Array.isArray(value)) return {items: value};
  return requireObject(value, '最近内容');
}

export async function resolve(address, _options, ctx) {
  switch (address) {
    case 'account=me':
      return {type: 'account', data: await readAccount(ctx)};
    case 'recent=studio':
      return {type: 'recent', data: await readRecent(ctx)};
    default:
      throw fail('未知的 AntiWave 地址', 'OBJECT_INVALID_REF');
  }
}
