const CAPTURE_SOURCE = 'webshot_404073bb_capture';
const SHOT_URL = /^https:\/\/webshot\.site\/shot\/[0-9a-f]{32}$/i;
const ALLOWED_PARAMS = new Set(['url', 'format', 'viewport', 'full_page', 'theme']);
const VIEWPORTS = new Set(['desktop', 'tablet', 'mobile']);
const THEMES = new Set(['system', 'light', 'dark']);
const IMAGE_FORMATS = new Set(['jpg', 'png', 'webp']);

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readParams(query) {
  const params = new URLSearchParams(query);
  const seen = new Set();
  for (const [key] of params) {
    if (!ALLOWED_PARAMS.has(key)) throw fail('OBJECT_INVALID_REF', `不支持的参数：${key}`);
    if (seen.has(key)) throw fail('OBJECT_INVALID_REF', `重复的参数：${key}`);
    seen.add(key);
  }
  return params;
}

function checkUrl(value) {
  if (!value) throw fail('OBJECT_INVALID_REF', '缺少 url 参数');
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw fail('OBJECT_INVALID_REF', 'url 不是合法的绝对地址');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw fail('OBJECT_INVALID_REF', 'url 仅支持 http 或 https');
  }
  return value;
}

function pickOption(params, key, allowed, fallback) {
  const value = params.get(key);
  if (value === null) return fallback;
  if (!allowed.has(value)) throw fail('OBJECT_INVALID_REF', `${key} 的取值不受支持`);
  return value;
}

function pickBool(params, key, fallback) {
  const value = params.get(key);
  if (value === null) return fallback;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw fail('OBJECT_INVALID_REF', `${key} 只能为 true 或 false`);
}

function readPdfFormat(params) {
  const format = params.get('format');
  if (format === null || format === 'pdf') return 'pdf';
  throw fail('OBJECT_INVALID_REF', 'pdf 对象的 format 只能为 pdf 或省略');
}

function parseRef(address) {
  const match = /^(screenshot|pdf)\?([^#]*)$/.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '地址应为 screenshot?url=... 或 pdf?url=...');
  const type = match[1];
  const params = readParams(match[2]);
  const url = checkUrl(params.get('url'));
  const viewport = pickOption(params, 'viewport', VIEWPORTS, 'desktop');
  const theme = pickOption(params, 'theme', THEMES, 'system');
  const fullPage = pickBool(params, 'full_page', false);
  const format = type === 'pdf'
    ? readPdfFormat(params)
    : pickOption(params, 'format', IMAGE_FORMATS, 'jpg');
  return { type, url, viewport, theme, fullPage, format };
}

function buildArgs(req) {
  return {
    url: req.url,
    viewport: req.viewport,
    full_page: req.fullPage,
    format: req.format,
    theme: req.theme,
    include_preview: false
  };
}

function tryJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function isTextBlock(block) {
  return Boolean(block) && block.type === 'text' && typeof block.text === 'string';
}

function readTextMeta(content) {
  if (!Array.isArray(content)) return null;
  for (const block of content) {
    if (!isTextBlock(block)) continue;
    const meta = tryJson(block.text);
    if (isRecord(meta) && 'image_url' in meta) return meta;
  }
  return null;
}

function readMeta(result) {
  const structured = result.structuredContent;
  if (isRecord(structured)) return structured;
  const fromText = readTextMeta(result.content);
  if (isRecord(fromText)) return fromText;
  throw fail('UPSTREAM_INVALID_RESPONSE', 'Webshot 未返回可解析的捕获元数据');
}

function validImageUrl(value) {
  return typeof value === 'string' && SHOT_URL.test(value);
}

function validFormat(value, expected) {
  return typeof value === 'string' && value.toLowerCase() === expected;
}

function normalize(meta, req) {
  if (meta.ok !== true) throw fail('CAPTURE_FAILED', 'Webshot 返回了未成功的捕获结果');
  if (!validImageUrl(meta.image_url)) throw fail('UPSTREAM_INVALID_RESPONSE', 'Webshot 返回的 image_url 不符合公开链接格式');
  if (!validFormat(meta.format, req.format)) throw fail('UPSTREAM_INVALID_RESPONSE', 'Webshot 返回的 format 与请求不一致');
  return {
    type: req.type,
    data: {
      ...meta,
      url: req.url,
      viewport: req.viewport,
      full_page: req.fullPage
    }
  };
}

function captureErrorMessage(result) {
  const content = isRecord(result) && Array.isArray(result.content) ? result.content : [];
  for (const block of content) {
    if (isTextBlock(block) && block.text.trim()) return block.text.trim().slice(0, 500);
  }
  return 'Webshot 捕获失败';
}

export async function resolve(address, _options, ctx) {
  const req = parseRef(address);
  const result = await ctx.mcp.call(CAPTURE_SOURCE, buildArgs(req));
  if (!isRecord(result) || result.isError) {
    throw fail('CAPTURE_FAILED', captureErrorMessage(result));
  }
  return normalize(readMeta(result), req);
}
