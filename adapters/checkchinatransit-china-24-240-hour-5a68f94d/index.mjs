const TOOL_BY_TYPE = {
  transit: 'check_china_twov_nationality_eligibility',
  route: 'validate_third_country_itinerary_rule',
};

function invalidRef(message = '未知地址') {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function upstreamError(message) {
  return Object.assign(new Error(message), { code: 'UPSTREAM_ERROR' });
}

function decodePart(raw, label) {
  let text;
  try {
    text = decodeURIComponent(String(raw).replace(/\+/g, ' '));
  } catch {
    throw invalidRef(`${label} 的 URL 编码无效`);
  }
  const value = text.trim();
  if (!value) throw invalidRef(`${label} 不能为空`);
  return value;
}

function parseRoute(raw) {
  const index = raw.indexOf('~');
  if (index <= 0) throw invalidRef('route 地址格式应为 <inboundFrom>~<outboundTo>');
  return {
    inboundFrom: decodePart(raw.slice(0, index), 'inboundFrom'),
    outboundTo: decodePart(raw.slice(index + 1), 'outboundTo'),
  };
}

function parseAddress(address) {
  if (typeof address !== 'string') throw invalidRef();
  const separator = address.indexOf('=');
  if (separator <= 0) throw invalidRef('地址格式应为 <type>=<value>');
  const type = address.slice(0, separator).trim().toLowerCase();
  const raw = address.slice(separator + 1);
  if (type === 'transit') {
    return { type, params: { nationality: decodePart(raw, 'nationality') } };
  }
  if (type === 'route') return { type, params: parseRoute(raw) };
  throw invalidRef();
}

function firstText(result) {
  const content = result && Array.isArray(result.content) ? result.content : [];
  const part = content.find(
    (item) => item && item.type === 'text' && typeof item.text === 'string',
  );
  return part ? part.text : '';
}

function parsePayload(result) {
  if (
    result &&
    result.structuredContent !== undefined &&
    result.structuredContent !== null
  ) {
    return result.structuredContent;
  }
  const text = firstText(result);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function extractData(result) {
  if (result && result.isError) {
    const detail = firstText(result).slice(0, 300) || '未提供错误详情';
    throw upstreamError(`上游工具返回错误：${detail}`);
  }
  const data = parsePayload(result);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw upstreamError('上游未返回可解析的对象数据');
  }
  return data;
}

export async function resolve(address, _options, ctx) {
  const { type, params } = parseAddress(address);
  const tool = TOOL_BY_TYPE[type];
  const result = await ctx.mcp.call(tool, params);
  const data = extractData(result);
  return { type, data };
}
