const SOURCES = {
  place: 'shiptrail_get_port',
  shipment: 'shiptrail_get_ship',
  trend: 'shiptrail_get_trends',
};

function invalidRef() {
  return Object.assign(new Error('未知的 Shiptrail 地址'), { code: 'OBJECT_INVALID_REF' });
}

function contentText(value) {
  if (!Array.isArray(value?.content)) return '';
  return value.content
    .map((part) => (part && typeof part.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join('\n')
    .trim();
}

function messageOf(value) {
  return contentText(value) || (typeof value?.message === 'string' ? value.message : '');
}

function upstreamError(message, notFound = false) {
  return Object.assign(new Error(message || 'Shiptrail 上游读取失败'), {
    code: notFound ? 'OBJECT_NOT_FOUND' : 'UPSTREAM_ERROR',
  });
}

function decode(result) {
  if (result?.isError) {
    const text = messageOf(result) || 'Shiptrail 上游返回错误';
    const notFound = /not found|no such|no vessel|no port|unknown (vessel|port|mmsi|locode)/i.test(text);
    throw upstreamError(text, notFound);
  }

  let data = result?.structuredContent;
  if (data === undefined || data === null) {
    const text = contentText(result);
    if (!text) throw upstreamError('Shiptrail 上游未返回数据');
    try {
      data = JSON.parse(text);
    } catch {
      throw upstreamError('Shiptrail 上游未返回可解析的 JSON');
    }
  }

  if (data === null || typeof data !== 'object') {
    throw upstreamError('Shiptrail 上游返回的数据不是对象');
  }
  return data;
}

function isArgumentError(value) {
  if (value?.isError === false) return false;
  return /invalid (arguments?|params?|parameters?)|missing required|required (argument|parameter|property)|unexpected (argument|key|property)|unknown (argument|key|property)/i.test(
    messageOf(value),
  );
}

async function callPort(ctx, locode) {
  try {
    const first = await ctx.mcp.call(SOURCES.place, { port: locode });
    if (!isArgumentError(first)) return first;
  } catch (error) {
    if (!isArgumentError(error)) throw error;
  }
  return ctx.mcp.call(SOURCES.place, { locode });
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw invalidRef();

  const place = /^place=([A-Za-z]{2}[A-Za-z0-9]{3})$/.exec(address);
  if (place) {
    const result = await callPort(ctx, place[1].toUpperCase());
    return { type: 'place', data: decode(result) };
  }

  const shipment = /^shipment=(\d{9})$/.exec(address);
  if (shipment) {
    const result = await ctx.mcp.call(SOURCES.shipment, { mmsi: shipment[1] });
    return { type: 'shipment', data: decode(result) };
  }

  if (address === 'trend=current') {
    const result = await ctx.mcp.call(SOURCES.trend, {});
    return { type: 'trend', data: decode(result) };
  }

  throw invalidRef();
}
