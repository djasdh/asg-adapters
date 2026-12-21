const SOURCE_BRIEF = 'cryptonews_is_brief';
const SOURCE_MARKET = 'cryptonews_is_market';

function fail(message, code) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function collectText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .map(item => (typeof item?.text === 'string' ? item.text : ''))
    .filter(Boolean)
    .join('\n')
    .trim();
}

function parseText(result) {
  const text = collectText(result);
  if (!text) fail('上游未返回可解析内容', 'OBJECT_UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    fail('上游响应不是有效 JSON', 'OBJECT_UPSTREAM_ERROR');
  }
}

function upstreamError(result) {
  const text = collectText(result);
  const needsAuth = /unauthor|forbidden|oauth|api[ -]?key|sign.?in|\b401\b|\b403\b/i.test(text);
  fail(text || '上游读取失败', needsAuth ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR');
}

function payloadOf(result) {
  if (result?.isError) upstreamError(result);
  const data = result?.structuredContent ?? parseText(result);
  if (!isRecord(data)) fail('上游响应不是对象', 'OBJECT_UPSTREAM_ERROR');
  return data;
}

async function read(ctx, source, args) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    fail(`调用上游失败：${error?.message ?? error}`, 'OBJECT_UPSTREAM_ERROR');
  }
  return payloadOf(result);
}

export async function resolve(address, _options, ctx) {
  const text = typeof address === 'string' ? address : '';

  if (text === 'news=daily') {
    return { type: 'news', data: await read(ctx, SOURCE_BRIEF, {}) };
  }

  if (text === 'crypto=market') {
    return { type: 'crypto', data: await read(ctx, SOURCE_MARKET, {}) };
  }

  fail('未知地址；可用地址为 news=daily 或 crypto=market', 'OBJECT_INVALID_REF');
}
