const PREFIX = 'zip-codes-com-location-intelligence-6361af9c';
const LOCATION_RE = /^location=(\d{5})$/;
const ADDRESS_RE = /^address=([^\r\n]+)$/;
const ZIP_FIELDS = ['zip', 'zip_code', 'zipcode', 'postal_code', 'postalCode', 'zip5'];
const ZIP_VALUE_RE = /^(\d{5})(?:-\d{4})?$/;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function firstText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const part = content.find((item) => item && item.type === 'text' && typeof item.text === 'string');
  return part ? part.text : '';
}

function parseText(result) {
  const text = firstText(result);
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function readResult(result, label) {
  if (!result) throw fail(`${label}失败：上游未返回结果。`);
  if (result.isError) {
    const detail = firstText(result);
    const auth = /auth|api.?key|credit|payment|unauthor|forbidden/i.test(detail);
    throw fail(`${label}失败${detail ? `：${detail}` : '。'}`, auth ? 'OBJECT_AUTH_REQUIRED' : undefined);
  }
  const data = result.structuredContent ?? parseText(result);
  if (data === undefined || data === null) throw fail(`${label}失败：上游返回为空或无法解析。`);
  return data;
}

function zipFromRecord(record) {
  if (!record || typeof record !== 'object') return null;
  for (const key of ZIP_FIELDS) {
    const value = record[key];
    if (typeof value !== 'string') continue;
    const match = ZIP_VALUE_RE.exec(value.trim());
    if (match) return match[1];
  }
  return null;
}

function postalCode(data) {
  const containers = [data, data?.address, data?.standardized, data?.result, data?.data];
  for (const container of containers) {
    const zip = zipFromRecord(container);
    if (zip) return zip;
  }
  return null;
}

async function resolveAddress(address, ctx) {
  const result = await ctx.mcp.call('validate_address', { address });
  const data = readResult(result, '地址校验');
  const zip = postalCode(data);
  if (!zip) return { type: 'address', data };
  return {
    type: 'address',
    data,
    links: {
      location: {
        ref: `${PREFIX}@location=${zip}`,
        text: `ZIP ${zip} 的位置情报`
      }
    }
  };
}

export async function resolve(address, _options, ctx) {
  const location = LOCATION_RE.exec(address);
  if (location) {
    const result = await ctx.mcp.call('zip_lookup', { zip: location[1] });
    return { type: 'location', data: readResult(result, 'ZIP 位置查询') };
  }

  const addressMatch = ADDRESS_RE.exec(address);
  if (addressMatch) {
    const streetAddress = addressMatch[1].trim();
    if (!streetAddress) throw fail('地址不能为空。', 'OBJECT_INVALID_REF');
    return resolveAddress(streetAddress, ctx);
  }

  throw fail('未知地址：请使用 location=<5位ZIP> 或 address=<街道地址>。', 'OBJECT_INVALID_REF');
}
