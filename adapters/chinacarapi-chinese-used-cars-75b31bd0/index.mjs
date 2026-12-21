const ADAPTER_ID = 'chinacarapi-chinese-used-cars-75b31bd0';
const SOURCES = new Set(['dongchedi', 'che168', 'che168_domestic']);
const WRAPPER_KEYS = ['listing', 'car', 'result', 'data', 'item'];
const CALL_SOURCE = 'chinacar_chinese_car';

function adapterError(code, message) {
  return Object.assign(new Error(message), { code });
}

function parseRef(address) {
  const match = /^listing=([^;]+)(?:;source=([a-z0-9_]+))?$/.exec(String(address || ''));
  if (!match) {
    throw adapterError('OBJECT_INVALID_REF', '地址格式应为 listing=<id>[;source=<source>]');
  }
  let id;
  try {
    id = decodeURIComponent(match[1]);
  } catch {
    throw adapterError('OBJECT_INVALID_REF', 'listing 地址中的 id 编码无效');
  }
  if (!id || id.length > 512) {
    throw adapterError('OBJECT_INVALID_REF', 'listing 地址中的 id 为空或过长');
  }
  const source = match[2];
  if (source && !SOURCES.has(source)) {
    throw adapterError('OBJECT_INVALID_REF', '不支持的 source，应为 dongchedi、che168 或 che168_domestic');
  }
  return { id, source };
}

function resultText(result) {
  const content = result && Array.isArray(result.content) ? result.content : [];
  return content
    .filter((item) => item && item.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n')
    .trim();
}

function upstreamError(raw) {
  const text = String(raw || '上游读取失败').trim();
  const lower = text.toLowerCase();
  if (/unauthor|401|api key|oauth|authenticat|credential|token|密钥|凭据/.test(lower)) {
    return adapterError('OBJECT_AUTH_REQUIRED', '读取失败：需要有效的 ChinaCarAPI 凭据');
  }
  if (/not found|no such|404|does not exist|不存在|已删除|removed/.test(lower)) {
    return adapterError('OBJECT_NOT_FOUND', '未找到对应车辆');
  }
  return adapterError('OBJECT_UPSTREAM_ERROR', `上游读取失败：${text.slice(0, 300)}`);
}

function thrownError(error) {
  if (error && typeof error.code === 'string' && error.code.startsWith('OBJECT_')) return error;
  return upstreamError(error && error.message ? error.message : error);
}

function resultData(result) {
  if (!result) throw adapterError('OBJECT_UPSTREAM_ERROR', '上游没有返回 MCP 结果');
  if (result.isError) throw upstreamError(resultText(result));
  if (result.structuredContent != null) return result.structuredContent;

  const text = resultText(result);
  if (!text) throw adapterError('OBJECT_UPSTREAM_ERROR', '上游返回了空响应');
  try {
    return JSON.parse(text);
  } catch {
    if (text.includes('... (truncated)')) {
      throw adapterError('OBJECT_UPSTREAM_ERROR', '上游详情文本被截断，无法解析完整 JSON');
    }
    throw upstreamError(text);
  }
}

function unwrapListing(value, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 4) return null;
  if (Array.isArray(value)) {
    return value.length === 1 ? unwrapListing(value[0], depth + 1) : null;
  }
  if (value.id != null && value.id !== '') return value;

  for (const key of WRAPPER_KEYS) {
    const nested = value[key];
    if (nested && typeof nested === 'object') {
      const found = unwrapListing(nested, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

export async function resolve(address, _options, ctx) {
  const { id, source } = parseRef(address);
  const args = { id, lang: 'en' };
  if (source) args.source = source;

  let result;
  try {
    result = await ctx.mcp.call(CALL_SOURCE, args);
  } catch (error) {
    throw thrownError(error);
  }

  const listing = unwrapListing(resultData(result));
  if (!listing) {
    throw adapterError('OBJECT_INVALID_DATA', '上游返回中没有可识别的车辆记录');
  }
  return { type: 'listing', data: listing };
}

export { ADAPTER_ID };
