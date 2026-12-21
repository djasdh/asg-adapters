const AUTH_RE = /unauthori[sz]ed|forbidden|api[ _-]?key|credential|oauth|bearer|\b401\b|\b403\b/i;
const NOT_FOUND_RE = /not found|unknown|no such|\b404\b/i;

function invalidRef(message) {
  throw Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function parseAddress(address) {
  const match = /^satellite=([a-z0-9][a-z0-9-]{1,39})@(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)$/.exec(address);
  if (!match) invalidRef('卫星地址格式应为 satellite=<family>@<lat>,<lon>');
  const latitude = Number(match[2]);
  const longitude = Number(match[3]);
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    invalidRef('经纬度超出有效范围');
  }
  return { family: match[1], latitude, longitude };
}

function messageOf(input) {
  if (input instanceof Error) return input.message;
  const content = input?.content;
  if (Array.isArray(content)) {
    const text = content.find((item) => item.type === 'text')?.text;
    if (text) return text;
  }
  return typeof input === 'string' ? input : '未知上游错误';
}

function mapError(input) {
  const message = messageOf(input);
  if (AUTH_RE.test(message)) {
    return Object.assign(new Error(`Off-Nadir Delta 需要有效的 API 凭据（Bearer API key 或 OAuth）：${message}`), {
      code: 'OBJECT_AUTH_REQUIRED',
    });
  }
  if (NOT_FOUND_RE.test(message)) {
    return Object.assign(new Error(`上游未找到该卫星或其预测结果：${message}`), {
      code: 'OBJECT_NOT_FOUND',
    });
  }
  return new Error(`上游卫星预测失败：${message}`);
}

function decodeResult(result) {
  const text = Array.isArray(result?.content)
    ? result.content.find((item) => item.type === 'text')?.text
    : undefined;
  let data = result?.structuredContent;
  if (data === undefined || data === null) {
    if (!text) throw new Error('上游未返回可解析的数据');
    data = JSON.parse(text);
  }
  if (data === null || data === undefined) throw new Error('上游未返回可解析的数据');
  return Array.isArray(data) ? { passes: data } : data;
}

export async function resolve(address, _options, ctx) {
  const query = parseAddress(address);
  let result;
  try {
    result = await ctx.mcp.call('off_nadir_delta_predict_satellite_passes', {
      latitude: query.latitude,
      longitude: query.longitude,
      satellite: query.family,
    });
  } catch (error) {
    throw mapError(error);
  }
  if (result?.isError) throw mapError(result);
  return { type: 'satellite', data: decodeResult(result) };
}
