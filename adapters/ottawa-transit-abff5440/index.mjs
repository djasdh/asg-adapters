const TOOLS = Object.freeze({
  transit: 'next_departures',
  event: 'road_events',
  park: 'park_and_ride',
});

function invalid(message = '未知地址') {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function toObject(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  return { result: value };
}

function parsePoint(latText, lonText) {
  const lat = Number(latText);
  const lon = Number(lonText);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    throw invalid('坐标超出有效范围');
  }
  return { lat, lon };
}

function parseAddress(address) {
  const stop = /^transit=stop:(\d{4})$/.exec(address);
  if (stop) return { type: 'transit', args: { stop_code: stop[1] } };

  const geo = /^(event|park)=near:(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)$/.exec(address);
  if (!geo) throw invalid();
  return { type: geo[1], args: parsePoint(geo[2], geo[3]) };
}

function textOf(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  return blocks
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
    .trim();
}

function decode(result) {
  if (result?.isError) {
    const detail = textOf(result);
    throw Object.assign(new Error(detail || '上游工具返回错误'), { code: 'OBJECT_UPSTREAM_ERROR' });
  }
  if (result?.structuredContent !== undefined) return toObject(result.structuredContent);

  const text = textOf(result);
  if (!text) throw Object.assign(new Error('上游未返回内容'), { code: 'OBJECT_EMPTY_RESPONSE' });
  try {
    return toObject(JSON.parse(text));
  } catch {
    return { text };
  }
}

export async function resolve(address, options, ctx) {
  const { type, args } = parseAddress(address);
  const result = await ctx.mcp.call(TOOLS[type], args);
  return { type, data: decode(result) };
}
