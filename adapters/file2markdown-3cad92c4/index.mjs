const SOURCE_KEY = 'f2m_convert_url';
const REF_PATTERN = /^(document|email|pdf)=url=(.+)$/;

function refError(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function parseHttpUrl(raw) {
  let parsed;
  try {
    parsed = new URL(decodeURIComponent(raw));
  } catch {
    throw refError('URL 编码或 URL 本身无效');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw refError('仅支持公开的 http(s) URL');
  }
  return parsed.href;
}

function parseAddress(address) {
  const match = REF_PATTERN.exec(typeof address === 'string' ? address : '');
  if (!match) {
    throw refError('地址格式应为 <adapter>@<document|email|pdf>=url=<URL 编码后的公开 http(s) URL>');
  }
  return { type: match[1], url: parseHttpUrl(match[2]) };
}

function textOf(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((item) => item && item.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n')
    .trim();
}

function parseJsonObject(text) {
  try {
    const value = JSON.parse(text);
    return isPlainObject(value) ? value : null;
  } catch {
    return null;
  }
}

function extractData(result) {
  const structured = result?.structuredContent;
  if (isPlainObject(structured)) {
    return structured;
  }
  const text = textOf(result);
  if (!text) {
    throw Object.assign(new Error('上游未返回转换内容'), { code: 'OBJECT_NOT_FOUND' });
  }
  return parseJsonObject(text) ?? { markdown: text };
}

function clip(text, maxLength = 400) {
  return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
}

function classifyError(message) {
  const lower = message.toLowerCase();
  if (/401|403|unauthor|forbidden|api key/.test(lower)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/429|rate limit|quota|daily limit/.test(lower)) {
    return 'OBJECT_RATE_LIMITED';
  }
  if (/404|not found|unsupported|invalid url|blocked/.test(lower)) {
    return 'OBJECT_NOT_FOUND';
  }
  return 'UPSTREAM_ERROR';
}

function upstreamError(result) {
  const message = clip(textOf(result) || '上游未说明错误原因');
  return Object.assign(new Error(`上游转换失败：${message}`), {
    code: classifyError(message),
  });
}

export async function resolve(address, _options, ctx) {
  const { type, url } = parseAddress(address);
  const result = await ctx.mcp.call(SOURCE_KEY, { url });
  if (result?.isError) {
    throw upstreamError(result);
  }
  return { type, data: extractData(result) };
}
