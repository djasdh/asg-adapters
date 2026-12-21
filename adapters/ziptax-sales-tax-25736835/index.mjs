const ADAPTER_ID = 'ziptax-sales-tax-25736835';
const TOOL_LOOKUP = 'ziptax_lookup_tax_rate';
const TOOL_METRICS = 'ziptax_get_account_metrics';

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function contentText(result) {
  const items = Array.isArray(result?.content) ? result.content : [];
  const textItem = items.find((item) => item?.type === 'text' && typeof item.text === 'string');
  return textItem?.text ?? '';
}

function parseToolResult(result) {
  if (result?.isError) {
    const text = contentText(result);
    const auth = /api key|unauthori[sz]ed|forbidden|\b401\b|\b403\b/i.test(text);
    throw fail(text || 'ZipTax 上游调用失败', auth ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR');
  }
  if (result?.structuredContent != null) return result.structuredContent;
  const text = contentText(result);
  if (!text) throw fail('ZipTax 上游未返回内容', 'OBJECT_UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('ZipTax 上游返回了无法解析的内容', 'OBJECT_UPSTREAM_ERROR');
  }
}

function validCoordinates(lat, lng) {
  const valid = Number.isFinite(lat) && Number.isFinite(lng)
    && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
  if (!valid) throw fail('经纬度超出有效范围', 'OBJECT_INVALID_REF');
  return { kind: 'coords', lat, lng };
}

function coordinateLocation(latText, lngText) {
  return validCoordinates(Number(latText), Number(lngText));
}

function decodeAddress(encoded) {
  let address;
  try {
    address = decodeURIComponent(encoded);
  } catch {
    throw fail('地址编码无效', 'OBJECT_INVALID_REF');
  }
  if (!address.trim() || /[\u0000-\u001f\u007f]/.test(address)) {
    throw fail('地址为空或包含控制字符', 'OBJECT_INVALID_REF');
  }
  return { kind: 'address', address };
}

function parseRef(address) {
  if (typeof address !== 'string') throw fail('未知地址', 'OBJECT_INVALID_REF');
  const addressMatch = /^location=address:(.+)$/.exec(address);
  if (addressMatch) return decodeAddress(addressMatch[1]);
  const coordMatch = /^location=lat:(-?\d+(?:\.\d+)?),lng:(-?\d+(?:\.\d+)?)$/.exec(address);
  if (coordMatch) return coordinateLocation(coordMatch[1], coordMatch[2]);
  throw fail('未知地址', 'OBJECT_INVALID_REF');
}

function parseQuery(query) {
  const text = String(query ?? '').trim();
  if (!text) throw fail('请输入完整街道地址或“纬度,经度”', 'OBJECT_INVALID_REF');
  const coordMatch = /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/.exec(text);
  if (coordMatch) return coordinateLocation(coordMatch[1], coordMatch[2]);
  if (/[\u0000-\u001f\u007f]/.test(text)) throw fail('查询包含控制字符', 'OBJECT_INVALID_REF');
  return { kind: 'address', address: text };
}

function locationArgs(location) {
  if (location.kind === 'address') return { address: location.address };
  return { lat: String(location.lat), lng: String(location.lng) };
}

function refFor(location) {
  if (location.kind === 'address') {
    return `${ADAPTER_ID}@location=address:${encodeURIComponent(location.address)}`;
  }
  return `${ADAPTER_ID}@location=lat:${location.lat},lng:${location.lng}`;
}

function resultText(data) {
  return typeof data === 'string' ? data : JSON.stringify(data);
}

async function lookupTax(location, ctx) {
  const result = await ctx.mcp.call(TOOL_LOOKUP, locationArgs(location));
  return parseToolResult(result);
}

async function accountMetrics(ctx) {
  const result = await ctx.mcp.call(TOOL_METRICS, {});
  return parseToolResult(result);
}

export async function resolve(address, _options, ctx) {
  if (address === 'account=current') {
    return { type: 'account', data: await accountMetrics(ctx) };
  }
  const location = parseRef(address);
  return { type: 'location', data: await lookupTax(location, ctx) };
}

export const engine = {
  id: 'gateway.search:ziptax-sales-tax-25736835',
  group: 'gateway.search',
  name: 'ziptax-sales-tax-25736835',
  displayName: 'ZipTax 地址税率查询',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['200 Spectrum Center Dr, Irvine, CA', '40.7128,-74.0060']
  }],
  runtime: {
    kind: 'search',
    async search(query, _options, ctx) {
      const startedAt = Date.now();
      try {
        const location = parseQuery(query);
        const data = await lookupTax(location, ctx);
        return {
          ok: true,
          latencyMs: Date.now() - startedAt,
          results: [{
            ref: refFor(location),
            text: `ZipTax 税率查询结果：${resultText(data)}`
          }]
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: {
            kind: 'api',
            message: error?.message || 'ZipTax 查询失败'
          }
        };
      }
    }
  }
};
