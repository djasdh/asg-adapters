const ADAPTER_ID = 'zillow-property-data-zillodata-95ad8d42';
const ZPID_SOURCE = 'zillow_property_data_get_home_by_zpid';
const ADDRESS_SOURCE = 'zillow_property_data_get_home_by_address';
const KNOWN_CODES = new Set([
  'OBJECT_INVALID_REF',
  'OBJECT_NOT_FOUND',
  'OBJECT_AUTH_REQUIRED',
  'OBJECT_UPSTREAM_ERROR',
]);

function coded(message, code) {
  const error = message instanceof Error ? message : new Error(message);
  error.code = code;
  return error;
}

function invalidRef(message = '地址格式无效') {
  return coded(message, 'OBJECT_INVALID_REF');
}

function classify(input) {
  if (KNOWN_CODES.has(input?.code)) return input.code;
  const text = typeof input === 'string'
    ? input
    : `${input?.code ?? ''} ${input?.status ?? ''} ${input?.message ?? ''}`;
  const lower = text.toLowerCase();
  if (/unauth|oauth|401|403|forbidden|credential|sign[ -]?in|login/.test(lower)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/\b404\b|not[ _-]?found|no (?:home|result|match)/.test(lower)) {
    return 'OBJECT_NOT_FOUND';
  }
  return 'OBJECT_UPSTREAM_ERROR';
}

function resultText(result) {
  const part = Array.isArray(result?.content)
    ? result.content.find((item) => typeof item?.text === 'string')
    : undefined;
  return part?.text ?? '';
}

function decodeResult(result) {
  if (result?.isError) {
    const text = resultText(result) || '上游工具返回错误';
    throw coded(new Error(text), classify({ message: text, code: result?.code }));
  }
  let data = result?.structuredContent;
  if (data === undefined) {
    const text = resultText(result);
    if (!text) throw coded(new Error('上游未返回可解析的内容'), 'OBJECT_UPSTREAM_ERROR');
    try {
      data = JSON.parse(text);
    } catch {
      throw coded(new Error('上游返回的内容不是 JSON'), 'OBJECT_UPSTREAM_ERROR');
    }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw coded(new Error('上游返回的房产记录不是对象'), 'OBJECT_UPSTREAM_ERROR');
  }
  return data;
}

async function callUpstream(ctx, source, args) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    throw coded(new Error(String(error?.message || '上游调用失败')), classify(error));
  }
  return decodeResult(result);
}

function parseZpid(raw) {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(raw)) throw invalidRef('zpid 格式无效');
  return raw;
}

function parseAddress(raw) {
  let value;
  try {
    value = decodeURIComponent(raw);
  } catch {
    throw invalidRef('地址编码无效');
  }
  value = value.trim();
  if (!value || value.length > 300) throw invalidRef('地址为空或过长');
  return value;
}

function parseRef(address) {
  const match = /^listing=(?:(addr):)?(.+)$/.exec(String(address ?? ''));
  if (!match) throw invalidRef();
  return match[1]
    ? { kind: 'address', value: parseAddress(match[2]) }
    : { kind: 'zpid', value: parseZpid(match[2]) };
}

export async function resolve(address, _options, ctx) {
  const target = parseRef(address);
  const isAddress = target.kind === 'address';
  const source = isAddress ? ADDRESS_SOURCE : ZPID_SOURCE;
  const args = isAddress ? { address: target.value } : { zpid: target.value };
  const data = await callUpstream(ctx, source, args);
  return { type: 'listing', data };
}
