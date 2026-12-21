const COMPANY_TOOL = 'plainprobe/company-enrichment-by-domain';
const DOCUMENT_TOOL = 'plainprobe/document-to-markdown';
const TRANSCRIPT_TOOL = 'plainprobe/youtube-transcript-ai';

const DOMAIN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_HOSTS = new Set(['youtube.com', 'm.youtube.com', 'music.youtube.com']);

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  throw error;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function textOf(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function throwUpstream(result, label) {
  const text = textOf(result);
  if (/(?:401|403|unauthori[sz]ed|forbidden|invalid token|missing token)/i.test(text)) {
    fail(`${label}需要有效的 Apify 访问令牌`, 'OBJECT_AUTH_REQUIRED');
  }
  if (/(?:404|not found|no (?:data|results?|transcript))/i.test(text)) {
    fail(`${label}未找到`, 'OBJECT_NOT_FOUND');
  }
  fail(`${label}读取失败${text ? `：${text.slice(0, 300)}` : ''}`, 'OBJECT_UPSTREAM_ERROR');
}

function tryJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function shape(value, field) {
  if (Array.isArray(value)) {
    return value.length === 1 && isRecord(value[0]) ? value[0] : { items: value };
  }
  if (isRecord(value)) return value;
  return typeof value === 'string' ? { [field]: value } : { value };
}

function decodePayload(result, label, field) {
  if (!result) fail('上游未返回结果', 'OBJECT_UPSTREAM_ERROR');
  if (result.isError) throwUpstream(result, label);

  const structured = result.structuredContent;
  if (structured != null) return shape(structured, field);

  const text = textOf(result);
  if (!text) fail(`${label}上游返回为空`, 'OBJECT_NOT_FOUND');

  const parsed = tryJson(text);
  return parsed === undefined ? { [field]: text } : shape(parsed, field);
}

async function callUpstream(tool, args, label, field, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    fail(`${label}读取失败：${error?.message || '上游调用异常'}`, 'OBJECT_UPSTREAM_ERROR');
  }
  return decodePayload(result, label, field);
}

function decodePart(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    fail('对象标识不是有效的 URL 编码', 'OBJECT_INVALID_REF');
  }
}

function parseHttpUrl(raw) {
  const text = /^https?:\/\//i.test(raw) ? raw : decodePart(raw);
  let url;
  try {
    url = new URL(text);
  } catch {
    fail('对象地址必须是有效的 HTTP(S) URL', 'OBJECT_INVALID_REF');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    fail('对象地址必须是有效的 HTTP(S) URL', 'OBJECT_INVALID_REF');
  }
  url.hash = '';
  return url;
}

function normalizeDomain(raw) {
  const domain = decodePart(raw).trim().toLowerCase().replace(/\.$/, '');
  if (!DOMAIN.test(domain)) fail('公司对象必须使用有效的域名', 'OBJECT_INVALID_REF');
  return domain;
}

function documentUrl(raw) {
  return parseHttpUrl(raw).href;
}

function youtubePathId(url, parts) {
  if (url.pathname === '/watch') return url.searchParams.get('v');
  return ['shorts', 'embed', 'live'].includes(parts[0]) ? parts[1] : null;
}

function youtubeId(raw) {
  if (VIDEO_ID.test(raw)) return raw;

  const url = parseHttpUrl(raw);
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const parts = url.pathname.split('/').filter(Boolean);
  let id = null;

  if (host === 'youtu.be') id = parts[0];
  else if (YOUTUBE_HOSTS.has(host)) id = youtubePathId(url, parts);

  if (!VIDEO_ID.test(id || '')) fail('YouTube 视频 ID 或链接无效', 'OBJECT_INVALID_REF');
  return id;
}

async function resolveCompany(raw, ctx) {
  const domain = normalizeDomain(raw);
  const data = await callUpstream(COMPANY_TOOL, { domain }, '公司资料', 'company', ctx);
  return { type: 'company', data };
}

async function resolvePdf(raw, ctx) {
  const url = documentUrl(raw);
  const data = await callUpstream(DOCUMENT_TOOL, { url }, '文档', 'markdown', ctx);
  return { type: 'pdf', data };
}

async function resolveTranscript(raw, ctx) {
  const id = youtubeId(raw);
  const url = `https://www.youtube.com/watch?v=${id}`;
  const data = await callUpstream(TRANSCRIPT_TOOL, { url }, '视频文字记录', 'transcript', ctx);
  return { type: 'transcript', data };
}

const HANDLERS = new Map([
  ['company', resolveCompany],
  ['pdf', resolvePdf],
  ['transcript', resolveTranscript],
]);

function splitAddress(address) {
  if (typeof address !== 'string') fail('对象地址必须是字符串', 'OBJECT_INVALID_REF');
  const separator = address.indexOf('=');
  if (separator < 1 || separator === address.length - 1) {
    fail('对象地址缺少类型或标识', 'OBJECT_INVALID_REF');
  }
  return {
    type: address.slice(0, separator),
    value: address.slice(separator + 1),
  };
}

export async function resolve(address, _options, ctx) {
  const { type, value } = splitAddress(address);
  const handler = HANDLERS.get(type);
  if (!handler) fail('未知对象类型', 'OBJECT_INVALID_REF');
  return handler(value, ctx);
}
