const READ_TOOL = 'nestdaddy_read_page';
const TYPES = new Set(['article', 'news', 'paper']);

function invalidRef(message = '地址无效') {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function decodeUrl(raw) {
  let value = String(raw ?? '').trim();
  if (!/^https?:\/\//i.test(value)) {
    try {
      value = decodeURIComponent(value);
    } catch {
      throw invalidRef('URL 编码无效');
    }
  }
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw invalidRef('URL 格式无效');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw invalidRef('仅支持 http(s) URL');
  }
  return parsed.href;
}

function parseAddress(address) {
  const match = /^(article|news|paper)=(.+)$/.exec(String(address ?? ''));
  if (!match || !TYPES.has(match[1])) throw invalidRef('未知对象地址');
  return { type: match[1], url: decodeUrl(match[2]) };
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function textOf(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function upstreamError(result) {
  const reason = textOf(result);
  const error = new Error(reason || '上游读取失败');
  if (/unauthor|forbidden|api[\s_-]?key|bearer|\b401\b|\b403\b/i.test(reason)) {
    error.code = 'OBJECT_AUTH_REQUIRED';
  } else if (/not found|\b404\b/i.test(reason)) {
    error.code = 'OBJECT_NOT_FOUND';
  }
  return error;
}

function normalizeData(result) {
  if (isPlainObject(result?.structuredContent)) return result.structuredContent;
  const text = textOf(result);
  if (!text) throw Object.assign(new Error('上游未返回内容'), { code: 'OBJECT_NOT_FOUND' });
  try {
    const parsed = JSON.parse(text);
    if (isPlainObject(parsed)) return parsed;
  } catch {
    // 上游以纯文本返回正文时直接包装为对象数据。
  }
  return { text };
}

export async function resolve(address, options, ctx) {
  const { type, url } = parseAddress(address);
  const result = await ctx.mcp.call(READ_TOOL, { url });
  if (result?.isError) throw upstreamError(result);
  return { type, data: normalizeData(result) };
}
