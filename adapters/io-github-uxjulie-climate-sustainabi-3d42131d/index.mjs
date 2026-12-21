const ADAPTER_ID = 'io-github-uxjulie-climate-sustainabi-3d42131d';
const TYPES = new Set(['climate', 'carbon']);

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function parseAddress(address) {
  const prefix = `${ADAPTER_ID}@`;
  if (typeof address !== 'string' || !address.startsWith(prefix)) {
    throw invalidRef('未知地址');
  }
  const body = address.slice(prefix.length);
  const sep = body.indexOf('=');
  if (sep <= 0) throw invalidRef('地址应形如 climate=https://example.com');
  const type = body.slice(0, sep);
  if (!TYPES.has(type)) throw invalidRef('未知对象类型');
  let url;
  try {
    url = new URL(body.slice(sep + 1));
  } catch {
    throw invalidRef('地址中的 URL 无效');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw invalidRef('仅支持 http/https URL');
  }
  return { type, url: url.toString() };
}

function contentText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content.map((part) => (part && typeof part.text === 'string' ? part.text : '')).join('\n').trim();
}

function mapUpstreamError(error) {
  if (error && typeof error.code === 'string' && error.code.startsWith('OBJECT_')) return error;
  const message = String(error && error.message ? error.message : error || '');
  if (/401|403|unauthor|api[\s_-]?key|forbidden|invalid key/i.test(message)) {
    return Object.assign(new Error('需要有效的 ClimateUX API Key'), { code: 'OBJECT_AUTH_REQUIRED' });
  }
  if (/404|not found|unknown url/i.test(message)) {
    return Object.assign(new Error('未找到该网站的审计结果'), { code: 'OBJECT_NOT_FOUND' });
  }
  return new Error('调用 ClimateUX 上游失败');
}

function parseResult(result) {
  if (result && result.isError) throw mapUpstreamError(new Error(contentText(result) || '上游返回错误'));
  if (result && result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = contentText(result);
  if (!text) throw new Error('上游返回为空');
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('上游返回格式无法解析');
  }
  if (!parsed || typeof parsed !== 'object') throw new Error('上游返回的不是对象');
  return parsed;
}

export async function resolve(address, _options, ctx) {
  const { type, url } = parseAddress(address);
  let result;
  try {
    result = await ctx.mcp.call('climateux_sustainability_audit', { url });
  } catch (error) {
    throw mapUpstreamError(error);
  }
  const data = parseResult(result);
  return { type, data };
}
