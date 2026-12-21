const SOURCE = 'link_in_bio_enricher';
const URL_KEYS = ['url', 'profileUrl', 'profileURL', 'sourceUrl', 'inputUrl', 'bioUrl', 'pageUrl'];
const LIST_KEYS = ['profiles', 'items', 'results', 'records', 'output', 'data'];

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function decodeProfileAddress(raw) {
  let decoded;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    throw fail('OBJECT_INVALID_REF', 'profile 地址不是有效的 URL 编码');
  }
  let url;
  try {
    url = new URL(decoded);
  } catch {
    throw fail('OBJECT_INVALID_REF', 'profile 地址不是有效 URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw fail('OBJECT_INVALID_REF', '仅支持 http/https 的公开主页地址');
  }
  return url.toString();
}

function contentTexts(result) {
  if (!result || !Array.isArray(result.content)) return [];
  return result.content
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text.trim())
    .filter(Boolean);
}

function parseJsonText(texts) {
  if (!texts.length) return undefined;
  const candidates = [texts.join('\n'), ...texts];
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      // 尝试下一个候选文本块
    }
  }
  return undefined;
}

function readPayload(result) {
  const structured = result && result.structuredContent;
  if (structured && typeof structured === 'object' && Object.keys(structured).length > 0) {
    const nested = parseJsonText(contentTexts(structured));
    if (nested !== undefined) return nested;
    return structured;
  }
  const texts = contentTexts(result);
  const parsed = parseJsonText(texts);
  if (parsed !== undefined) return parsed;
  if (!texts.length) throw fail('OBJECT_INVALID_RESPONSE', '上游未返回可解析内容');
  throw fail('OBJECT_INVALID_RESPONSE', '上游响应不是有效 JSON');
}

function isAuthMessage(text) {
  return /(401|403|unauthori[sz]ed|forbidden|authentication|apify.*(token|key)|invalid.*(token|key))/i.test(text);
}

function throwIfToolError(result) {
  if (!result || !result.isError) return;
  const message = contentTexts(result).join('\n') || '上游工具返回错误';
  if (isAuthMessage(message)) throw fail('OBJECT_AUTH_REQUIRED', '读取失败，需要有效的 Apify 凭据: ' + message);
  if (/(404|not found|no .*found|empty)/i.test(message)) throw fail('OBJECT_NOT_FOUND', '未找到可读取的创作者档案: ' + message);
  throw fail('UPSTREAM_ERROR', '上游读取失败: ' + message);
}

function mapThrown(error) {
  const message = String((error && error.message) || error || '未知错误');
  if (isAuthMessage(message)) return fail('OBJECT_AUTH_REQUIRED', '读取失败，需要有效的 Apify 凭据: ' + message);
  return fail('UPSTREAM_ERROR', '调用上游失败: ' + message);
}

async function callActor(url, ctx) {
  if (!ctx || !ctx.mcp || typeof ctx.mcp.call !== 'function') {
    throw fail('UPSTREAM_ERROR', '未配置可用的 MCP 调用上下文');
  }
  try {
    return await ctx.mcp.call(SOURCE, { urls: [url] });
  } catch (error) {
    throw mapThrown(error);
  }
}

function recordUrl(record) {
  if (!record || typeof record !== 'object') return '';
  for (const key of URL_KEYS) {
    if (typeof record[key] === 'string' && record[key].trim()) return record[key].trim();
  }
  return '';
}

function normalizeUrl(value) {
  const text = String(value || '').trim().replace(/&amp;/g, '&');
  try {
    const url = new URL(text);
    url.hash = '';
    return url.toString().replace(/\/$/, '');
  } catch {
    return text.toLowerCase().replace(/\/$/, '');
  }
}

function selectFromList(list, targetUrl) {
  if (!list.length) throw fail('OBJECT_NOT_FOUND', '上游未返回任何档案记录');
  const target = normalizeUrl(targetUrl);
  const matches = list.filter((record) => normalizeUrl(recordUrl(record)) === target);
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) throw fail('OBJECT_INVALID_RESPONSE', '上游返回了多条匹配目标地址的档案');
  if (list.length === 1) return list[0];
  throw fail('OBJECT_NOT_FOUND', '上游返回多条记录，但无法确认与目标地址对应的档案');
}

function listFromPayload(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return null;
  for (const key of LIST_KEYS) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  return null;
}

function unwrapData(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return payload;
  const data = payload.data;
  if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  return payload;
}

function assertNoError(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return;
  if (typeof payload.error === 'string' && payload.error.trim()) {
    throw fail('UPSTREAM_ERROR', '上游返回错误: ' + payload.error.trim());
  }
  if (payload.success === false) throw fail('UPSTREAM_ERROR', '上游返回失败状态');
}

function extractProfile(payload, targetUrl) {
  assertNoError(payload);
  const current = unwrapData(payload);
  assertNoError(current);
  const list = listFromPayload(current);
  if (list) return selectFromList(list, targetUrl);
  if (current && typeof current === 'object' && !Array.isArray(current)) return current;
  throw fail('OBJECT_INVALID_RESPONSE', '上游响应不是档案对象');
}

export async function resolve(address, options, ctx) {
  const match = /^profile=([^\s]+)$/.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '地址格式应为 profile=<URL 编码的公开主页地址>');
  const targetUrl = decodeProfileAddress(match[1]);
  const result = await callActor(targetUrl, ctx);
  throwIfToolError(result);
  const payload = readPayload(result);
  return { type: 'profile', data: extractProfile(payload, targetUrl) };
}
