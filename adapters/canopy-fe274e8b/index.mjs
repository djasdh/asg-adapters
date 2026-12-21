const AUTH_RE = /401|403|unauthori[sz]ed|forbidden|api[-_ ]?key|credential/i;
const MISSING_RE = /404|not found|no (?:matching )?(?:product|offer)|invalid asin/i;

const OBJECTS = {
  product: { type: 'product', tool: 'canopy_product' },
  price: { type: 'price', tool: 'canopy_price' },
};

function fail(message, code) {
  throw Object.assign(new Error(message), { code });
}

function upstreamError(result) {
  const text = (result?.content ?? [])
    .filter((part) => part?.type === 'text')
    .map((part) => part.text)
    .join(' ')
    .trim();
  const message = text || 'Canopy 上游读取失败';
  if (AUTH_RE.test(message)) fail(message, 'OBJECT_AUTH_REQUIRED');
  if (MISSING_RE.test(message)) fail(message, 'OBJECT_NOT_FOUND');
  fail(message, 'UPSTREAM_ERROR');
}

function decode(result) {
  if (result?.isError) upstreamError(result);
  let data = result?.structuredContent;
  if (data === undefined) {
    const text = (result?.content ?? []).find((part) => part?.type === 'text')?.text;
    if (!text) fail('Canopy 响应缺少数据', 'UPSTREAM_INVALID_RESPONSE');
    try {
      data = JSON.parse(text);
    } catch {
      fail('Canopy 响应不是有效 JSON', 'UPSTREAM_INVALID_RESPONSE');
    }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    fail('Canopy 响应不是对象', 'UPSTREAM_INVALID_RESPONSE');
  }
  return data;
}

export async function resolve(address, _options, ctx) {
  const match = /^(product|price)=([A-Za-z0-9]{10})$/.exec(address);
  if (!match) fail('未知地址，需为 product=<ASIN> 或 price=<ASIN>', 'OBJECT_INVALID_REF');
  const spec = OBJECTS[match[1]];
  const result = await ctx.mcp.call(spec.tool, { asin: match[2].toUpperCase() });
  return { type: spec.type, data: decode(result) };
}
