const ADDRESS_PATTERN = /^(-?(?:\d+(?:\.\d+)?|\.\d+)),(-?(?:\d+(?:\.\d+)?|\.\d+))$/;

function fail(message, code) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function isNil(value) {
  return value === undefined || value === null;
}

function isTextPart(part) {
  return Boolean(part) && part.type === 'text' && typeof part.text === 'string';
}

function collectText(content) {
  if (!Array.isArray(content)) return '';
  return content
    .filter(isTextPart)
    .map((part) => part.text)
    .join(' ');
}

function classify(detail) {
  if (/auth|api[-_ ]?key|unauthor|forbidden|\b401\b|\b403\b/i.test(detail)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/not found|no result|no address|未找到|无结果/i.test(detail)) {
    return 'OBJECT_NOT_FOUND';
  }
  return 'OBJECT_UPSTREAM_ERROR';
}

function upstreamFailure(result) {
  const detail = collectText(result.content).trim().slice(0, 300);
  if (!detail) fail('BuddyGeo 返回工具错误', 'OBJECT_UPSTREAM_ERROR');
  fail(`BuddyGeo 返回工具错误：${detail}`, classify(detail));
}

function parseTextContent(content) {
  const text = collectText(content).trim();
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    fail('BuddyGeo 返回的文本不是有效 JSON', 'OBJECT_INVALID_RESPONSE');
  }
}

function readResult(result) {
  if (!result || typeof result !== 'object') {
    fail('BuddyGeo MCP 调用没有返回有效结果', 'OBJECT_INVALID_RESPONSE');
  }
  if (result.isError === true) upstreamFailure(result);
  const data = result.structuredContent ?? parseTextContent(result.content);
  if (isNil(data)) fail('BuddyGeo 未返回地址数据', 'OBJECT_INVALID_RESPONSE');
  return data;
}

function isEmpty(data) {
  if (Array.isArray(data)) return data.length === 0;
  if (isNil(data) || typeof data !== 'object') return false;
  return Object.keys(data).length === 0
    || (Array.isArray(data.results) && data.results.length === 0);
}

function inRange(lat, lon) {
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
}

function parseAddress(address) {
  if (typeof address !== 'string') {
    fail('地址格式应为 address=<lat>,<lon>', 'OBJECT_INVALID_REF');
  }
  const match = ADDRESS_PATTERN.exec(address);
  if (!match) {
    fail('地址格式应为 address=<lat>,<lon>', 'OBJECT_INVALID_REF');
  }
  const lat = Number(match[1]);
  const lon = Number(match[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    fail('经纬度必须是有限数值', 'OBJECT_INVALID_REF');
  }
  if (!inRange(lat, lon)) {
    fail('纬度须在 [-90, 90]、经度须在 [-180, 180] 内', 'OBJECT_INVALID_REF');
  }
  return { lat, lon };
}

export async function resolve(address, { signal } = {}, ctx) {
  const { lat, lon } = parseAddress(address);
  if (signal?.aborted) fail('请求已取消', 'OBJECT_REQUEST_ABORTED');
  const result = await ctx.mcp.call('buddygeo_reverse', { lat, lon });
  const data = readResult(result);
  if (isEmpty(data)) fail('该坐标未匹配到地址', 'OBJECT_NOT_FOUND');
  if (Array.isArray(data) || typeof data !== 'object') {
    fail('BuddyGeo 返回的地址结构无法识别', 'OBJECT_INVALID_RESPONSE');
  }
  return { type: 'address', data };
}
