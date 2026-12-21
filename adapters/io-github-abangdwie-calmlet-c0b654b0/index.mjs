const ADAPTER_ID = 'io-github-abangdwie-calmlet-c0b654b0';

const TOOL = {
  weather: 'weather_current',
  forecast: 'weather_forecast',
  email: 'email_validate'
};

const COORD_REF = /^(weather|forecast)=(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/;
const EMAIL_REF = /^email=([^\s]+)$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function invalidRef(message) {
  throw Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function contentText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function paymentRequired(result) {
  const structured = result && result.structuredContent;
  if (structured && typeof structured === 'object') {
    const keys = Object.keys(structured);
    if (keys.some((key) => key.toLowerCase().includes('x402'))) return true;
  }
  return /x402|payment[-_\s]?required/i.test(contentText(result));
}

function upstreamError(result) {
  if (paymentRequired(result)) {
    throw Object.assign(
      new Error('上游要求按次 x402 支付，当前调用未携带支付凭证'),
      { code: 'OBJECT_AUTH_REQUIRED' }
    );
  }
  const detail = contentText(result).slice(0, 300);
  throw new Error(detail ? `读取上游失败：${detail}` : '读取上游失败');
}

function asObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('上游响应不是 JSON 对象');
  }
  return value;
}

function parseJsonObject(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new Error('上游响应不是合法 JSON');
  }
  return asObject(value);
}

function parseData(result) {
  if (!result) throw new Error('上游响应为空');
  if (result.isError) upstreamError(result);
  if (result.structuredContent != null) return asObject(result.structuredContent);
  const text = contentText(result);
  if (!text) throw new Error('上游响应为空');
  return parseJsonObject(text);
}

async function callTool(ctx, tool, args) {
  const result = await ctx.mcp.call(tool, args);
  return parseData(result);
}

function inRange(value, min, max) {
  return Number.isFinite(value) && value >= min && value <= max;
}

function validCoordinates(lat, lon) {
  return inRange(lat, -90, 90) && inRange(lon, -180, 180);
}

function coordinateRef(kind, latText, lonText) {
  return `${ADAPTER_ID}@${kind}=${latText},${lonText}`;
}

async function resolveCoordinates(kind, latText, lonText, ctx) {
  const lat = Number(latText);
  const lon = Number(lonText);
  if (!validCoordinates(lat, lon)) invalidRef('经纬度超出范围');

  const spec = kind === 'weather'
    ? {
        type: 'weather',
        tool: TOOL.weather,
        other: 'forecast',
        otherText: '查看该位置的逐小时天气预报'
      }
    : {
        type: 'forecast',
        tool: TOOL.forecast,
        other: 'weather',
        otherText: '查看该位置的当前天气'
      };

  const data = await callTool(ctx, spec.tool, { lat, lon });
  return {
    type: spec.type,
    data,
    links: {
      [spec.other]: {
        ref: coordinateRef(spec.other, latText, lonText),
        text: spec.otherText
      }
    }
  };
}

async function resolveEmail(email, ctx) {
  if (!EMAIL_PATTERN.test(email)) invalidRef('邮箱地址格式无效');
  const data = await callTool(ctx, TOOL.email, { email });
  return { type: 'email', data };
}

export async function resolve(address, _options, ctx) {
  const coordinate = COORD_REF.exec(address);
  if (coordinate) {
    return resolveCoordinates(coordinate[1], coordinate[2], coordinate[3], ctx);
  }

  const email = EMAIL_REF.exec(address);
  if (email) return resolveEmail(email[1], ctx);

  return invalidRef('未知地址');
}
