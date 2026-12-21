const TOOL = 'deepaksheoran172--website-contact-extractor';
const SOCIAL_FIELDS = ['linkedin_url', 'twitter_url', 'github_url'];
const RECORD_KEYS = ['items', 'data', 'results', 'records', 'datasetItems'];

function fail(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function parseWebsite(address) {
  const match = /^contact=([^&]+)$/.exec(address);
  if (!match) throw fail('地址格式应为 contact=<URL 编码的网站 URL>', 'OBJECT_INVALID_REF');
  let text;
  try {
    text = decodeURIComponent(match[1]);
  } catch {
    throw fail('网站 URL 编码无效', 'OBJECT_INVALID_REF');
  }
  let url;
  try {
    url = new URL(text);
  } catch {
    throw fail('网站 URL 无效', 'OBJECT_INVALID_REF');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw fail('仅支持不含凭据的 http/https 网站 URL', 'OBJECT_INVALID_REF');
  }
  url.hash = '';
  return url.href;
}

function canonical(raw) {
  try {
    const url = new URL(raw);
    url.hash = '';
    url.hostname = url.hostname.toLowerCase().replace(/^www\./, '');
    return url.pathname === '/' && !url.search ? url.origin : url.href.replace(/\/$/, '');
  } catch {
    return null;
  }
}

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function asRecordArray(value) {
  if (Array.isArray(value)) return value;
  if (!isObject(value)) return null;
  for (const key of RECORD_KEYS) {
    if (Array.isArray(value[key])) return value[key];
  }
  if (typeof value.url === 'string') return [value];
  return null;
}

function parseRecordsFromText(text) {
  try {
    return asRecordArray(JSON.parse(text));
  } catch {
    return null;
  }
}

function textParts(result) {
  if (!Array.isArray(result?.content)) return [];
  return result.content.filter(part => part && part.type === 'text' && typeof part.text === 'string');
}

function readRecords(result) {
  const structured = asRecordArray(result?.structuredContent);
  if (structured) return structured;
  for (const part of textParts(result)) {
    const records = parseRecordsFromText(part.text);
    if (records) return records;
  }
  throw fail('上游响应中未找到联系人记录数组', 'OBJECT_UPSTREAM_ERROR');
}

function errorMessage(error) {
  return String(error?.message ?? error).slice(0, 500);
}

function classifyUpstreamError(message, prefix) {
  if (/401|403|unauthori[sz]ed|forbidden|authentication|token/i.test(message)) {
    return fail(`Apify 凭据无效或无权访问：${message}`, 'OBJECT_AUTH_REQUIRED');
  }
  return fail(`${prefix}${message}`, 'OBJECT_UPSTREAM_ERROR');
}

function resultErrorMessage(result) {
  const parts = textParts(result);
  const text = parts.length ? parts.map(part => part.text).join(' ').trim() : '未提供错误信息';
  return text.slice(0, 500);
}

function mapThrownError(error) {
  if (typeof error?.code === 'string' && error.code.startsWith('OBJECT_')) return error;
  return classifyUpstreamError(errorMessage(error), '调用 Apify MCP 失败：');
}

async function callActor(url, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(TOOL, { startUrls: [url] });
  } catch (error) {
    throw mapThrownError(error);
  }
  if (!result) throw fail('Apify MCP 未返回结果', 'OBJECT_UPSTREAM_ERROR');
  if (result.isError) throw classifyUpstreamError(resultErrorMessage(result), 'Apify 抓取失败：');
  return result;
}

function assertOptionalStrings(value, name) {
  if (value == null) return;
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) {
    throw fail(`上游字段 ${name} 格式无效`, 'OBJECT_UPSTREAM_ERROR');
  }
}

function assertOptionalString(value, name) {
  if (value != null && typeof value !== 'string') {
    throw fail(`上游字段 ${name} 格式无效`, 'OBJECT_UPSTREAM_ERROR');
  }
}

function validateRecord(record) {
  if (!isObject(record)) throw fail('上游联系人记录格式无效', 'OBJECT_UPSTREAM_ERROR');
  if (typeof record.url !== 'string' || canonical(record.url) === null) {
    throw fail('上游联系人记录缺少有效 url', 'OBJECT_UPSTREAM_ERROR');
  }
  assertOptionalStrings(record.emails, 'emails');
  assertOptionalStrings(record.phones, 'phones');
  for (const key of SOCIAL_FIELDS) assertOptionalString(record[key], key);
  return record;
}

function pickRecord(records, requestedUrl) {
  const wanted = canonical(requestedUrl);
  const matched = records.find(record => (
    isObject(record) &&
    typeof record.url === 'string' &&
    canonical(record.url) === wanted
  ));
  if (matched) return validateRecord(matched);
  if (records.length === 1) return validateRecord(records[0]);
  throw fail('未找到该网站的联系人抓取结果', 'OBJECT_NOT_FOUND');
}

export async function resolve(address, _options, ctx) {
  const url = parseWebsite(address);
  const result = await callActor(url, ctx);
  const records = readRecords(result);
  const data = pickRecord(records, url);
  return { type: 'contact', data };
}
