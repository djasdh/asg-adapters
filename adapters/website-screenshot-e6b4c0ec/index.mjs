const TOOL = 'website_screenshot_actor';
const SCREENSHOT_KEYS = new Set([
  'screenshoturl', 'screenshot', 'imageurl', 'image',
  'fileurl', 'file', 'downloadurl', 'download',
  'pngurl', 'jpegurl', 'jpgurl', 'pdfurl'
]);
const FILE_PATTERN = /\.(?:png|jpe?g|webp|pdf)(?:$|[?#])/i;
const MEDIA_QUERY = /[?&](?:format|type|ext)=(?:png|jpe?g|webp|pdf)(?:&|$)/i;
const HTTP_URL = /https?:\/\/[^\s"'<>)\]]+/gi;

function errorWithCode(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function decodeAddress(address) {
  const match = /^screenshot=([A-Za-z0-9_-]+)$/.exec(address || '');
  if (!match) {
    throw errorWithCode('地址应为 screenshot=<base64url(URL)>', 'OBJECT_INVALID_REF');
  }
  const text = Buffer.from(match[1], 'base64url').toString('utf8');
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    throw errorWithCode('截图目标不是有效 URL', 'OBJECT_INVALID_REF');
  }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
    throw errorWithCode('仅支持不含内嵌凭据的 HTTP(S) URL', 'OBJECT_INVALID_REF');
  }
  return parsed.href;
}

function tryJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function parseText(text) {
  const direct = tryJson(text);
  if (direct !== undefined) return direct;
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  if (fenced) {
    const parsed = tryJson(fenced[1].trim());
    if (parsed !== undefined) return parsed;
  }
  return { text };
}

function payloadFrom(response) {
  if (response?.structuredContent !== undefined && response.structuredContent !== null) {
    return response.structuredContent;
  }
  const texts = (response?.content ?? []).filter(
    (item) => item.type === 'text' && typeof item.text === 'string'
  );
  if (!texts.length) return null;
  return texts.length === 1
    ? parseText(texts[0].text)
    : texts.map((item) => parseText(item.text));
}

function isFileCandidate(value, key) {
  return SCREENSHOT_KEYS.has(key.toLowerCase()) ||
    FILE_PATTERN.test(value) ||
    MEDIA_QUERY.test(value);
}

function collectFiles(value, found, seen, key = '') {
  if (typeof value === 'string') {
    for (const raw of value.match(HTTP_URL) ?? []) {
      const candidate = raw.replace(/[.,;:]+$/, '');
      if (isFileCandidate(candidate, key) && !found.includes(candidate)) {
        found.push(candidate);
      }
    }
    return;
  }
  if (!value || typeof value !== 'object' || seen.has(value)) return;
  seen.add(value);
  for (const [childKey, child] of Object.entries(value)) {
    const items = Array.isArray(child) ? child : [child];
    for (const item of items) collectFiles(item, found, seen, childKey);
  }
}

function contentText(response) {
  return (response?.content ?? [])
    .filter((item) => item.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n');
}

function mapCallError(error) {
  const message = String(error?.message ?? error);
  if (error?.code === 'OBJECT_AUTH_REQUIRED' ||
      /authorization|unauthorized|authentication|token|401|403|forbidden/i.test(message)) {
    return errorWithCode('Apify 凭据缺失或无效，无法读取截图', 'OBJECT_AUTH_REQUIRED');
  }
  return errorWithCode(`调用上游截图服务失败：${message}`, 'OBJECT_UPSTREAM_ERROR');
}

function mapUpstreamError(response) {
  const text = contentText(response).slice(0, 500);
  if (/authorization|unauthorized|authentication|token|401|403|forbidden/i.test(text)) {
    return errorWithCode('Apify 凭据缺失或无效，无法读取截图', 'OBJECT_AUTH_REQUIRED');
  }
  return errorWithCode(`上游截图失败：${text || '未知错误'}`, 'OBJECT_UPSTREAM_ERROR');
}

function summarizeContent(content = []) {
  return content.map((item) => item.type === 'text'
    ? { type: 'text', text: item.text }
    : {
        type: item.type,
        mimeType: item.mimeType,
        encodedLength: typeof item.data === 'string' ? item.data.length : 0
      });
}

export async function resolve(address, _options, ctx) {
  const url = decodeAddress(address);
  let response;
  try {
    response = await ctx.mcp.call(TOOL, { urls: [url] });
  } catch (error) {
    throw mapCallError(error);
  }
  if (response?.isError) throw mapUpstreamError(response);

  const payload = payloadFrom(response);
  const files = [];
  collectFiles(payload, files, new Set());
  const images = (response?.content ?? []).filter(
    (item) => item.type === 'image' && typeof item.data === 'string'
  );
  if (!files.length && !images.length) {
    throw errorWithCode('上游未返回可用的截图文件', 'OBJECT_NOT_FOUND');
  }

  const data = {
    url,
    files,
    output: payload ?? { content: summarizeContent(response?.content) }
  };
  if (files.length) data.screenshotUrl = files[0];
  if (images.length) {
    data.mimeType = images[0].mimeType ?? 'image/png';
    data.contentBase64 = images[0].data;
  }
  return { type: 'screenshot', data };
}
