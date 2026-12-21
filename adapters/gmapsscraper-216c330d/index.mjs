const ADAPTER_ID = 'gmapsscraper-216c330d';

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  throw error;
}

function textContent(result) {
  if (!Array.isArray(result?.content)) return '';
  const part = result.content.find((item) => item?.type === 'text' && typeof item.text === 'string');
  return part ? part.text : '';
}

function raiseToolError(result) {
  const message = textContent(result) || '上游工具返回错误';
  if (/401|403|unauthor|forbidden|api[\s_-]?key|bearer|token|payment|subscription|plan/i.test(message)) {
    fail(message, 'OBJECT_AUTH_REQUIRED');
  }
  if (/404|not[\s_-]?found|no place|invalid place/i.test(message)) {
    fail(message, 'OBJECT_NOT_FOUND');
  }
  fail(message);
}

function readResult(result) {
  if (result?.isError) raiseToolError(result);
  if (result?.structuredContent !== undefined) return result.structuredContent;
  const text = textContent(result);
  if (!text) fail('上游未返回可解析的内容');
  try {
    return JSON.parse(text);
  } catch {
    fail('上游返回的内容不是有效 JSON');
  }
}

function decodePart(raw, label) {
  let value;
  try {
    value = decodeURIComponent(raw);
  } catch {
    fail(`${label}编码无效`, 'OBJECT_INVALID_REF');
  }
  value = value.trim();
  if (!value) fail(`${label}不能为空`, 'OBJECT_INVALID_REF');
  return value;
}

function withLinks(object, links) {
  return links ? { ...object, links } : object;
}

function websiteOf(data) {
  const candidate = data?.place ?? data;
  const website = candidate?.website;
  if (typeof website === 'string' && /^https?:\/\//i.test(website)) return website;
  return null;
}

function placeIdOf(data) {
  const candidate = data?.result ?? data?.place ?? data;
  const id = candidate?.place_id ?? candidate?.placeId ?? candidate?.place?.place_id;
  if (typeof id === 'string' && id.trim()) return id.trim();
  return null;
}

function normalizeEmails(data, url) {
  const list = Array.isArray(data) ? data : data?.emails;
  if (!Array.isArray(list)) fail('上游未返回邮箱列表');
  const emails = list
    .map((item) => (typeof item === 'string' ? item : item?.email ?? item?.address))
    .filter((item) => typeof item === 'string' && item.includes('@'));
  return { url, emails: [...new Set(emails)] };
}

async function resolvePlace(raw, ctx) {
  const placeId = decodePart(raw, 'Place ID');
  if (/\s/.test(placeId)) fail('Place ID 格式无效', 'OBJECT_INVALID_REF');
  const result = await ctx.mcp.call('get_place', { place_id: placeId });
  const data = readResult(result);
  const website = websiteOf(data);
  const links = website
    ? {
        emails: {
          ref: `${ADAPTER_ID}@email=${encodeURIComponent(website)}`,
          text: '提取该商家网站上的公开邮箱'
        }
      }
    : null;
  return withLinks({ type: 'place', data }, links);
}

async function resolveMap(raw, ctx) {
  const query = decodePart(raw, '地图查询');
  const result = await ctx.mcp.call('find_place_id', { query });
  const data = readResult(result);
  const placeId = placeIdOf(data);
  const links = placeId
    ? {
        place: {
          ref: `${ADAPTER_ID}@place=${encodeURIComponent(placeId)}`,
          text: '查看该地点的完整信息'
        }
      }
    : null;
  return withLinks({ type: 'map', data }, links);
}

async function resolveEmail(raw, ctx) {
  const url = decodePart(raw, '网页 URL');
  if (!/^https?:\/\//i.test(url)) fail('网页 URL 必须以 http:// 或 https:// 开头', 'OBJECT_INVALID_REF');
  const result = await ctx.mcp.call('extract_emails', { url });
  const data = readResult(result);
  return { type: 'email', data: normalizeEmails(data, url) };
}

export async function resolve(address, { signal, version }, ctx) {
  if (typeof address !== 'string') fail('地址无效', 'OBJECT_INVALID_REF');
  const separator = address.indexOf('=');
  if (separator < 1) fail('未知地址', 'OBJECT_INVALID_REF');
  const type = address.slice(0, separator);
  const raw = address.slice(separator + 1);
  if (!raw) fail('地址缺少标识', 'OBJECT_INVALID_REF');
  if (type === 'place') return resolvePlace(raw, ctx);
  if (type === 'map') return resolveMap(raw, ctx);
  if (type === 'email') return resolveEmail(raw, ctx);
  fail('未知地址', 'OBJECT_INVALID_REF');
}
