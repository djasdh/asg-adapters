const TOOL = 'bloodvenom1331--data-to-chart-race-video';

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function decodeInput(encoded) {
  if (!/^[A-Za-z0-9_-]+$/.test(encoded)) {
    throw fail('OBJECT_INVALID_REF', '无效的 video 地址：输入应为 base64url 编码的 JSON 对象');
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch (err) {
    throw fail('OBJECT_INVALID_REF', '无效的 video 地址：base64url 解码后不是合法 JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw fail('OBJECT_INVALID_REF', '无效的 video 地址：Actor 输入必须是 JSON 对象');
  }
  return parsed;
}

function upstreamText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function throwIfError(result) {
  if (!result || !result.isError) return;
  const detail = upstreamText(result) || '上游工具返回错误';
  if (/unauthor|forbidden|invalid token|401|403|auth/i.test(detail)) {
    throw fail('OBJECT_AUTH_REQUIRED', `Apify 需要有效凭据：${detail}`);
  }
  throw fail('OBJECT_UPSTREAM_ERROR', `上游工具调用失败：${detail}`);
}

function payloadOf(result) {
  if (result && result.structuredContent != null) return result.structuredContent;
  const text = upstreamText(result);
  if (!text) throw fail('OBJECT_EMPTY_RESPONSE', '上游未返回可用内容');
  try {
    return JSON.parse(text);
  } catch (err) {
    return { text };
  }
}

export async function resolve(address, options, ctx) {
  const match = /^video=([A-Za-z0-9_-]+)$/.exec(address);
  if (!match) {
    throw fail('OBJECT_INVALID_REF', '未知地址，应为 video=<base64url(JSON)>');
  }
  const input = decodeInput(match[1]);
  const result = await ctx.mcp.call(TOOL, input);
  throwIfError(result);
  const response = payloadOf(result);
  return { type: 'video', data: { input, result: response } };
}
