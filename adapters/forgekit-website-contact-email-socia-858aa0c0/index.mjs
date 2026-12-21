const ADAPTER_ID = 'forgekit-website-contact-email-socia-858aa0c0';
const SOURCE_ID = 'fk_website_contacts_extract';
const DOMAIN_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/;
const AUTH_RE = /(?:\b401\b|\b403\b|unauthori[sz]ed|forbidden|authentication|api[ _-]?token|bearer)/i;

function asgError(code, message, cause) {
  const error = new Error(message);
  error.code = code;
  if (cause !== undefined) error.cause = cause;
  return error;
}

function normalizeDomain(raw) {
  if (typeof raw !== 'string') {
    throw asgError('OBJECT_INVALID_REF', '域名必须为字符串');
  }
  const domain = raw.trim().toLowerCase().replace(/\.$/, '');
  if (!DOMAIN_RE.test(domain)) {
    throw asgError('OBJECT_INVALID_REF', `无效的域名引用：${raw}`);
  }
  return domain;
}

function parseAddress(address) {
  if (typeof address !== 'string') {
    throw asgError('OBJECT_INVALID_REF', '未知地址');
  }
  const match = /^contact=(.+)$/.exec(address);
  if (!match) {
    throw asgError('OBJECT_INVALID_REF', '未知地址，应为 contact=<domain>');
  }
  return normalizeDomain(match[1]);
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function toolMessage(result) {
  let message = '';
  const content = Array.isArray(result?.content) ? result.content : [];
  for (const part of content) {
    if (part && typeof part.text === 'string') message += ` ${part.text}`;
  }
  const trimmed = message.trim();
  if (trimmed) return trimmed.slice(0, 500);
  return '上游工具返回错误';
}

function mapError(message, cause) {
  const text = String(message ?? '').slice(0, 500);
  if (AUTH_RE.test(text)) {
    return asgError('OBJECT_AUTH_REQUIRED', 'Apify 凭据缺失或无效，无法读取网站联系方式', cause);
  }
  return asgError('OBJECT_UPSTREAM_ERROR', `上游读取失败：${text || '未知错误'}`, cause);
}

function decodeResult(result) {
  const structured = result?.structuredContent;
  if (structured !== undefined && structured !== null) return structured;
  const content = Array.isArray(result?.content) ? result.content : [];
  for (const part of content) {
    if (!part || part.type !== 'text' || typeof part.text !== 'string') continue;
    try {
      return JSON.parse(part.text);
    } catch {
      // 继续查找可解析的文本块
    }
  }
  throw asgError('OBJECT_UPSTREAM_ERROR', '上游未返回可解析的 JSON 结果');
}

async function invoke(domain, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(SOURCE_ID, { domain });
  } catch (error) {
    throw mapError(error?.message ?? String(error), error);
  }
  if (result?.isError) throw mapError(toolMessage(result));
  const data = decodeResult(result);
  if (!isRecord(data)) {
    throw asgError('OBJECT_UPSTREAM_ERROR', '上游返回的联系方式结果不是对象');
  }
  return data;
}

export async function resolve(address, _options, ctx) {
  const domain = parseAddress(address);
  const data = await invoke(domain, ctx);
  return { type: 'contact', data };
}

export const metadata = {
  adapterId: ADAPTER_ID,
  upstreamTools: ['extract_website_contacts'],
  readOnly: true
};
