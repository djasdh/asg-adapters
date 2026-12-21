const TOOL = 'cybermax/website-screenshot';

const CORE_KEYS = [
  'screenshotUrl', 'screenshotURL', 'screenshot_url',
  'imageUrl', 'imageURL', 'image_url',
  'screenshot', 'image', 'screenshots', 'images',
  'screenshotBase64', 'screenshot_base64', 'imageBase64', 'image_base64',
  'text', 'cleanText', 'clean_text', 'pageText', 'page_text', 'markdown', 'extractedText', 'extracted_text'
];

const META_KEYS = ['title', 'pageTitle', 'status', 'statusCode', 'status_code'];
const NEST_KEYS = ['data', 'result', 'output', 'item', 'items', 'records', 'pages', 'dataset', 'datasetItems'];

const SCREENSHOT_KEYS = [
  'screenshotUrl', 'screenshotURL', 'screenshot_url',
  'imageUrl', 'imageURL', 'image_url',
  'screenshot', 'image', 'screenshots', 'images'
];

const TEXT_KEYS = ['text', 'cleanText', 'clean_text', 'pageText', 'page_text', 'markdown', 'extractedText', 'extracted_text'];
const TITLE_KEYS = ['title', 'pageTitle', 'page_title'];
const STATUS_KEYS = ['status', 'statusCode', 'status_code', 'httpStatus', 'http_status'];
const URL_KEYS = ['url', 'pageUrl', 'page_url', 'finalUrl', 'final_url', 'resolvedUrl', 'resolved_url'];

function refError(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function fetchError(message, code = 'OBJECT_FETCH_FAILED') {
  return Object.assign(new Error(message), { code });
}

function parseAddress(address) {
  const match = /^page=(.+)$/.exec(address);
  if (!match) throw refError('未知地址，应为 page=<URL编码的网页地址>');

  let raw;
  try {
    raw = decodeURIComponent(match[1]);
  } catch {
    throw refError('网页地址不是有效的 URL 编码');
  }

  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw refError('网页地址格式无效');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw refError('仅支持 http 或 https 网页地址');
  }
  return parsed.href;
}

function hasAny(object, keys) {
  return keys.some((key) => object[key] !== undefined && object[key] !== null);
}

function findRecord(value, depth = 0) {
  if (depth > 5) return null;
  if (Array.isArray(value)) {
    for (const item of value.slice(0, 5)) {
      const found = findRecord(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (!value || typeof value !== 'object') return null;
  if (hasAny(value, CORE_KEYS)) return value;

  for (const key of NEST_KEYS) {
    const found = findRecord(value[key], depth + 1);
    if (found) return found;
  }
  return hasAny(value, META_KEYS) ? value : null;
}

function pick(record, keys) {
  for (const key of keys) {
    if (record?.[key] !== undefined && record[key] !== null) return record[key];
  }
  for (const containerKey of ['metadata', 'meta']) {
    const nested = record?.[containerKey];
    if (!nested || typeof nested !== 'object') continue;
    for (const key of keys) {
      if (nested[key] !== undefined && nested[key] !== null) return nested[key];
    }
  }
  return undefined;
}

function asText(value) {
  if (typeof value === 'string') return value.trim() || undefined;
  if (Array.isArray(value)) {
    const joined = value.filter((part) => typeof part === 'string').join('\n').trim();
    return joined || undefined;
  }
  return undefined;
}

function dataUri(part) {
  const mime = part.mimeType || part.contentType || 'image/png';
  return `data:${mime};base64,${part.data ?? part.base64}`;
}

function asImage(value) {
  if (Array.isArray(value)) return asImage(value[0]);
  if (typeof value === 'string') return value.trim() || undefined;
  if (!value || typeof value !== 'object') return undefined;

  const direct = pick(value, ['url', 'src', 'href', 'dataUri', 'data_uri']);
  if (typeof direct === 'string' && direct.trim()) return direct.trim();

  const base64 = pick(value, ['base64', 'data']);
  if (typeof base64 === 'string' && base64) {
    return dataUri({ mimeType: pick(value, ['mimeType', 'mime_type', 'contentType']), data: base64 });
  }
  return undefined;
}

function resolveScreenshot(record) {
  const direct = asImage(pick(record, SCREENSHOT_KEYS));
  if (direct) return direct;

  const base64 = asText(pick(record, ['screenshotBase64', 'screenshot_base64', 'imageBase64', 'image_base64']));
  if (!base64) return undefined;

  const mime = asText(pick(record, ['mimeType', 'mime_type', 'contentType'])) || 'image/png';
  return dataUri({ mimeType: mime, data: base64 });
}

function compact(object) {
  return Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined && value !== null && value !== ''));
}

function normalize(record, requestedUrl, fallbackImage) {
  const screenshot = resolveScreenshot(record) ?? fallbackImage;
  const text = asText(pick(record, TEXT_KEYS));
  if (!screenshot && !text) throw fetchError('上游响应中没有可用的截图或页面正文');

  const finalUrl = asText(pick(record, URL_KEYS)) || requestedUrl;
  return compact({
    url: finalUrl,
    requestedUrl,
    title: asText(pick(record, TITLE_KEYS)),
    status: Number.isFinite(Number(pick(record, STATUS_KEYS))) ? Number(pick(record, STATUS_KEYS)) : undefined,
    text,
    screenshot
  });
}

function jsonRecord(text) {
  try {
    return findRecord(JSON.parse(text));
  } catch {
    return null;
  }
}

function parseContent(content) {
  const parts = Array.isArray(content) ? content : [];
  const imagePart = parts.find((part) => part?.type === 'image' && typeof part.data === 'string');
  const image = imagePart ? dataUri(imagePart) : undefined;
  const texts = parts.filter((part) => part?.type === 'text' && typeof part.text === 'string').map((part) => part.text);

  for (const text of texts) {
    const record = jsonRecord(text);
    if (record) return { record, image };
  }

  const plain = texts.map((text) => text.trim()).filter(Boolean).join('\n');
  if (image) return { record: { text: plain || undefined, screenshot: image }, image };
  return {};
}

function responseText(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  return parts
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join(' ')
    .trim();
}

function callError(result) {
  const message = responseText(result) || '上游工具返回错误';
  if (/(401|403|unauthorized|forbidden|authorization|api token|authentication)/i.test(message)) {
    return fetchError(`需要有效的 Apify 凭据：${message}`, 'OBJECT_AUTH_REQUIRED');
  }
  return fetchError(`Capturewren 截图失败：${message}`);
}

function decodeResponse(result, requestedUrl) {
  const contentResult = parseContent(result?.content);
  let record = result?.structuredContent != null ? findRecord(result.structuredContent) : null;
  record = record ?? contentResult.record ?? null;
  if (!record) throw fetchError('无法解析上游响应');
  return normalize(record, requestedUrl, contentResult.image);
}

async function invoke(url, ctx) {
  try {
    return await ctx.mcp.call(TOOL, { url });
  } catch (error) {
    if (error?.code) throw error;
    throw fetchError(`无法连接 Capturewren 上游：${error?.message || String(error)}`);
  }
}

export async function resolve(address, _options, ctx) {
  const url = parseAddress(address);
  const result = await invoke(url, ctx);
  if (result?.isError) throw callError(result);
  return { type: 'capture', data: decodeResponse(result, url) };
}
