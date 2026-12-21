const ADAPTER_ID = 'pagepeeker-62eba1cf';

export async function resolve(address, _context, ctx) {
  if (address === 'usage=current') return resolveUsage(ctx);
  const shot = /^screenshot=(.+)$/.exec(address);
  if (shot) return resolveScreenshot(shot[1], ctx);
  throw invalidRef('未知地址；可用 screenshot=<网页 URL 编码> 或 usage=current');
}

async function resolveScreenshot(rawUrl, ctx) {
  const url = decodeTargetUrl(rawUrl);
  const result = await ctx.mcp.call('take_screenshot', { url });
  const data = { ...normalizeResult(result), requestedUrl: url };
  return { type: 'screenshot', data };
}

async function resolveUsage(ctx) {
  const result = await ctx.mcp.call('get_usage', {});
  return { type: 'usage', data: normalizeResult(result) };
}

function decodeTargetUrl(raw) {
  let url;
  try {
    url = decodeURIComponent(raw);
  } catch {
    throw invalidRef('screenshot 地址不是有效的 URL 编码');
  }
  if (!isWebUrl(url)) throw invalidRef('screenshot 地址必须是 http 或 https URL');
  return url;
}

function isWebUrl(value) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function normalizeResult(result) {
  if (result?.isError) throw upstreamFailure(errorText(result));
  const texts = collectTexts(result?.content);
  const data = parsePayload(result?.structuredContent, texts);
  if (isRecord(result?.structuredContent) && texts.length > 0) data.text = texts.join('\n');
  const images = collectImages(result?.content);
  if (images.length > 0) data.images = images;
  if (Object.keys(data).length === 0) throw upstreamFailure('返回了空结果');
  return data;
}

function parsePayload(structured, texts) {
  if (isRecord(structured)) return { ...structured };
  if (texts.length === 1) {
    const parsed = tryJson(texts[0]);
    if (isRecord(parsed)) return { ...parsed };
  }
  return texts.length > 0 ? { text: texts.join('\n') } : {};
}

function collectTexts(content) {
  if (!Array.isArray(content)) return [];
  const texts = [];
  for (const item of content) {
    if (item?.type === 'text' && typeof item.text === 'string') texts.push(item.text);
  }
  return texts;
}

function collectImages(content) {
  if (!Array.isArray(content)) return [];
  const images = [];
  for (const item of content) {
    if (item?.type === 'image') images.push(toImage(item));
  }
  return images;
}

function toImage(item) {
  const mimeType = typeof item.mimeType === 'string' ? item.mimeType : 'image/png';
  if (typeof item.url === 'string') return { mimeType, url: item.url };
  if (typeof item.data === 'string') {
    return { mimeType, dataUri: `data:${mimeType};base64,${item.data}` };
  }
  return { mimeType };
}

function errorText(result) {
  const parts = [];
  if (typeof result?.message === 'string') parts.push(result.message);
  parts.push(...collectTexts(result?.content));
  if (isRecord(result?.structuredContent)) parts.push(JSON.stringify(result.structuredContent));
  return parts.join('\n').slice(0, 1000) || '未知错误';
}

function upstreamFailure(message) {
  const auth = isAuthMessage(message);
  const prefix = auth ? 'PagePeeker 需要有效的 API 密钥或授权' : 'PagePeeker 调用失败';
  const error = new Error(`${prefix}: ${message}`);
  error.code = auth ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR';
  return error;
}

function isAuthMessage(message) {
  return /auth|unauthor|api[\s_-]?key|sign[\s-]?in|oauth|credential|forbidden|401|403|未授权|密钥|登录/i.test(message);
}

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function tryJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
