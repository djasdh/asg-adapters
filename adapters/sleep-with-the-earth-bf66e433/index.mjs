const COORDS = /^(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)$/;

function invalid(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function upstreamText(result) {
  return (result.content ?? [])
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function asObject(value) {
  if (!value) return null;
  if (typeof value !== 'object' || Array.isArray(value)) return null;
  return value;
}

function decode(result) {
  if (result.isError) throw new Error(upstreamText(result) || '上游读取失败');
  const structured = asObject(result.structuredContent);
  if (structured) return structured;
  const text = upstreamText(result);
  if (!text) throw new Error('上游未返回内容');
  try {
    const parsed = asObject(JSON.parse(text));
    if (parsed) return parsed;
  } catch {
    // 上游返回的是说明文本，按文本对象保留。
  }
  return { text };
}

function inRange(value, min, max) {
  return value >= min && value <= max;
}

function parseCoordinates(place) {
  const match = COORDS.exec(place);
  if (!match) return null;
  const latitude = Number(match[1]);
  const longitude = Number(match[2]);
  if (!inRange(latitude, -90, 90) || !inRange(longitude, -180, 180)) {
    throw invalid('地点经纬度超出范围');
  }
  return { latitude, longitude };
}

function readPlace(params) {
  const place = (params.get('place') ?? '').trim();
  if (!place) throw invalid('place 引用缺少地点');
  return place;
}

function copyParam(params, args, name) {
  const value = params.get(name);
  if (value) args[name] = value;
}

function placeArgs(address) {
  const params = new URLSearchParams(address);
  const place = readPlace(params);
  const args = parseCoordinates(place) ?? { city: place };
  copyParam(params, args, 'date');
  copyParam(params, args, 'timezone');
  return args;
}

function noteQuestion(address) {
  const params = new URLSearchParams(address);
  const question = (params.get('note') ?? '').trim();
  if (!question) throw invalid('note 引用缺少问题');
  return question;
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw invalid('地址必须是字符串');
  if (address.startsWith('place=')) {
    const result = await ctx.mcp.call('swe_earth_tonight', placeArgs(address));
    return { type: 'place', data: decode(result) };
  }
  if (address.startsWith('note=')) {
    const result = await ctx.mcp.call('swe_sound_guide', {
      question: noteQuestion(address),
    });
    return { type: 'note', data: decode(result) };
  }
  throw invalid('未知地址，应为 place=... 或 note=...');
}
