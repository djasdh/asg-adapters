import { Buffer } from 'node:buffer';

const SOURCE = 'calotype_screenshot';
const PREFIX = 'screenshot=';
const MAX_URL_LENGTH = 2048;

const DEFAULTS = Object.freeze({
  full_page: false,
  width: 1280,
  height: 800,
  format: 'jpeg',
  dark_mode: false,
  block_ads: true,
  scroll_y: 0
});

const LIMITS = Object.freeze({
  width: [100, 3840],
  height: [100, 2160],
  scroll_y: [0, 20000]
});

const FORMATS = new Set(['png', 'jpeg', 'webp']);

const FORMAT_BY_MIME = Object.freeze({
  'image/png': 'png',
  'image/jpeg': 'jpeg',
  'image/webp': 'webp'
});

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function readError(code, message) {
  return Object.assign(new Error(message), { code });
}

function parseBoolean(name, raw) {
  if (raw === '1' || raw === 'true') return true;
  if (raw === '0' || raw === 'false') return false;
  throw invalidRef(`参数 ${name} 只能是 0/1 或 true/false`);
}

function parseInteger(name, raw, [min, max]) {
  if (!/^\d+$/.test(raw)) throw invalidRef(`参数 ${name} 必须是非负整数`);
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw invalidRef(`参数 ${name} 超出范围 ${min}..${max}`);
  }
  return value;
}

function parseFormat(raw) {
  if (!FORMATS.has(raw)) throw invalidRef('参数 format 仅支持 png、jpeg、webp');
  return raw;
}

const OPTION_PARSERS = Object.freeze({
  full_page: (raw) => parseBoolean('full_page', raw),
  width: (raw) => parseInteger('width', raw, LIMITS.width),
  height: (raw) => parseInteger('height', raw, LIMITS.height),
  format: parseFormat,
  dark_mode: (raw) => parseBoolean('dark_mode', raw),
  block_ads: (raw) => parseBoolean('block_ads', raw),
  scroll_y: (raw) => parseInteger('scroll_y', raw, LIMITS.scroll_y)
});

function validateCombination(options) {
  if (options.full_page && options.scroll_y !== 0) {
    throw invalidRef('full_page=1 时不能同时指定 scroll_y');
  }
}

function parseOptions(search) {
  const options = { ...DEFAULTS };
  if (!search) return options;
  const params = new URLSearchParams(search);
  for (const [key, raw] of params) {
    const parse = Object.hasOwn(OPTION_PARSERS, key) ? OPTION_PARSERS[key] : null;
    if (!parse) throw invalidRef(`未知参数 ${key}`);
    options[key] = parse(raw);
  }
  validateCombination(options);
  return options;
}

function parseUrl(url) {
  try {
    return new URL(url);
  } catch {
    throw invalidRef('URL 格式无效');
  }
}

function isHttpUrl(parsed) {
  return parsed.protocol === 'http:' || parsed.protocol === 'https:';
}

function hasCredentials(parsed) {
  return Boolean(parsed.username || parsed.password);
}

function validateTargetUrl(url) {
  if (!url || url.length > MAX_URL_LENGTH) {
    throw invalidRef('URL 为空或超过 2048 个字符');
  }
  const parsed = parseUrl(url);
  if (!isHttpUrl(parsed)) throw invalidRef('仅支持 http 或 https URL');
  if (hasCredentials(parsed)) throw invalidRef('URL 不能包含用户名或密码');
}

function decodeTarget(encoded) {
  try {
    return decodeURIComponent(encoded);
  } catch {
    throw invalidRef('URL 的 percent-encoding 无效');
  }
}

function parseRef(address) {
  if (typeof address !== 'string') throw invalidRef('地址必须是字符串');
  if (!address.startsWith(PREFIX)) {
    throw invalidRef('未知地址；应使用 calotype-9a96e64a@screenshot=...');
  }
  const [encoded, ...rest] = address.slice(PREFIX.length).split('?');
  if (!encoded) throw invalidRef('缺少目标 URL');
  const url = decodeTarget(encoded);
  validateTargetUrl(url);
  return { url, options: parseOptions(rest.join('?')) };
}

function buildArgs(url, options) {
  const args = {
    url,
    full_page: options.full_page,
    width: options.width,
    height: options.height,
    format: options.format,
    dark_mode: options.dark_mode,
    block_ads: options.block_ads
  };
  if (options.scroll_y > 0) args.scroll_y = options.scroll_y;
  return args;
}

function resultText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter((item) => item && item.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n')
    .trim();
}

function authRelated(text) {
  return /missing_key|invalid_key|unauthori[sz]ed|api key|401/i.test(text);
}

function upstreamError(result) {
  const text = resultText(result);
  const message = text || '上游截图失败';
  return readError(
    authRelated(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_READ_FAILED',
    message
  );
}

function transportError(error) {
  const message = error instanceof Error ? error.message : String(error);
  return readError(
    authRelated(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_READ_FAILED',
    `上游调用失败：${message}`
  );
}

async function callScreenshot(url, options, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(SOURCE, buildArgs(url, options));
  } catch (error) {
    throw transportError(error);
  }
  if (!result) throw readError('OBJECT_READ_FAILED', '上游返回空响应');
  if (result.isError) throw upstreamError(result);
  return result;
}

function extractImage(result) {
  const content = Array.isArray(result.content) ? result.content : [];
  const image = content.find((item) => item && item.type === 'image');
  if (!image || typeof image.data !== 'string' || !image.data) {
    throw readError('OBJECT_READ_FAILED', '上游未返回图片数据');
  }
  if (
    typeof image.mimeType !== 'string' ||
    !Object.hasOwn(FORMAT_BY_MIME, image.mimeType)
  ) {
    throw readError(
      'OBJECT_READ_FAILED',
      `上游返回了不支持的图片类型：${image.mimeType || '未知'}`
    );
  }
  return image;
}

function buildData(url, options, result) {
  const image = extractImage(result);
  const data = {
    url,
    format: FORMAT_BY_MIME[image.mimeType],
    mimeType: image.mimeType,
    imageBase64: image.data,
    imageBytes: Buffer.from(image.data, 'base64').length,
    options
  };
  const summary = resultText(result);
  if (summary) data.summary = summary;
  return data;
}

export async function resolve(address, _context, ctx) {
  const { url, options } = parseRef(address);
  const result = await callScreenshot(url, options, ctx);
  return { type: 'screenshot', data: buildData(url, options, result) };
}
