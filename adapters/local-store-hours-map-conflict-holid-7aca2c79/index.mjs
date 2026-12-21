const TOOL_NAME = 'check_local_hours_holiday';
const ADDRESS_RE = /^store_hours=(.+)$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const URL_RE = /^https:\/\/[^\s]+$/i;
const ALLOWED_COUNTRIES = new Set(['US', 'UK', 'CN']);
const ALLOWED_KEYS = new Set([
  'place_id',
  'store_name',
  'city',
  'official_url',
  'business_name',
  'target_date',
  'country',
]);

function fail(message, code = 'OBJECT_INVALID_REF') {
  throw Object.assign(new Error(message), { code });
}

function parseParams(raw) {
  const params = new URLSearchParams(raw);
  const args = {};
  for (const [key, value] of params) {
    if (!ALLOWED_KEYS.has(key)) fail(`不支持的参数: ${key}`);
    if (value.trim() === '') fail(`参数不能为空: ${key}`);
    if (Object.hasOwn(args, key)) fail(`参数重复: ${key}`);
    args[key] = value.trim();
  }
  return args;
}

function validateFormats(args) {
  if (args.target_date && !DATE_RE.test(args.target_date)) {
    fail('target_date 须为 YYYY-MM-DD 格式');
  }
  if (args.country && !ALLOWED_COUNTRIES.has(args.country)) {
    fail('country 仅支持 US、UK 或 CN');
  }
  if (args.official_url && !URL_RE.test(args.official_url)) {
    fail('official_url 须为 https 地址');
  }
}

function validateLocator(args) {
  const hasPlace = Boolean(args.place_id);
  const hasStore = Boolean(args.store_name && args.city);
  const hasOfficial = Boolean(args.official_url && args.business_name);
  if (!hasPlace && !hasStore && !hasOfficial) {
    fail('需要提供 place_id，或 store_name+city，或 official_url+business_name');
  }
}

function errorText(result) {
  if (!Array.isArray(result?.content)) return '上游调用失败';
  const parts = result.content
    .filter((item) => item && item.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text.trim())
    .filter(Boolean);
  return parts.length ? parts.join(' ') : '上游调用失败';
}

function mapUpstreamError(message) {
  const lower = message.toLowerCase();
  if (
    lower.includes('401') ||
    lower.includes('402') ||
    lower.includes('403') ||
    lower.includes('unauthorized') ||
    lower.includes('payment required') ||
    lower.includes('api key')
  ) {
    fail(message, 'OBJECT_AUTH_REQUIRED');
  }
  if (
    lower.includes('404') ||
    lower.includes('not found') ||
    lower.includes('no location') ||
    lower.includes('could not resolve')
  ) {
    fail(message, 'OBJECT_NOT_FOUND');
  }
  fail(message, 'OBJECT_UPSTREAM_ERROR');
}

function parseText(text) {
  const trimmed = text.trim();
  if (!trimmed) fail('上游未返回内容', 'OBJECT_UPSTREAM_ERROR');
  try {
    return JSON.parse(trimmed);
  } catch {
    return { text: trimmed };
  }
}

function extractData(result) {
  if (result?.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const textItem = Array.isArray(result?.content)
    ? result.content.find((item) => item && item.type === 'text' && typeof item.text === 'string')
    : null;
  if (!textItem) fail('上游未返回可解析数据', 'OBJECT_UPSTREAM_ERROR');
  return parseText(textItem.text);
}

export async function resolve(address, _options, ctx) {
  const match = ADDRESS_RE.exec(address);
  if (!match) fail('未知地址，应为 store_hours=<参数>');
  const args = parseParams(match[1]);
  validateFormats(args);
  validateLocator(args);

  const result = await ctx.mcp.call(TOOL_NAME, args);
  if (result?.isError) mapUpstreamError(errorText(result));

  const data = extractData(result);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    fail('上游返回格式不符合预期', 'OBJECT_UPSTREAM_ERROR');
  }
  return { type: 'store_hours', data };
}
