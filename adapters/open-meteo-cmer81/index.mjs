const ADAPTER_ID = 'open-meteo-cmer81';
const SOURCE_FORECAST = 'open_meteo_cmer81_weather_forecast';
const SOURCE_GEOCODING = 'open_meteo_cmer81_geocoding';
const SOURCE_ARCHIVE = 'open_meteo_cmer81_weather_archive';

const NUMBER_PATTERN = '-?\\d+(?:\\.\\d+)?';
const COORD_PAIR_PATTERN = new RegExp(`^(${NUMBER_PATTERN}),(${NUMBER_PATTERN})$`);
const ARCHIVE_PATTERN = new RegExp(
  `^(${NUMBER_PATTERN}),(${NUMBER_PATTERN}),(\\d{4}-\\d{2}-\\d{2}),(\\d{4}-\\d{2}-\\d{2})$`,
);

function fail(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function textContent(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  let text = '';
  for (const part of content) {
    if (part?.type === 'text' && typeof part.text === 'string') {
      text += part.text;
    }
  }
  return text;
}

function parseToolResult(result, label) {
  if (result?.isError) {
    throw fail(textContent(result).trim() || `${label}工具返回错误`, 'UPSTREAM_ERROR');
  }
  const structured = result?.structuredContent;
  if (structured != null) return structured;

  const text = textContent(result).trim();
  if (!text) throw fail(`${label}上游未返回内容`, 'UPSTREAM_ERROR');

  try {
    return JSON.parse(text);
  } catch {
    throw fail(`${label}上游响应不是有效 JSON`, 'UPSTREAM_ERROR');
  }
}

function assertUpstreamData(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw fail(`${label}上游响应不是对象`, 'UPSTREAM_ERROR');
  }
  if (value.error === true) {
    const reason = typeof value.reason === 'string' ? value.reason : `${label}请求失败`;
    throw fail(reason, 'UPSTREAM_ERROR');
  }
  return value;
}

async function callUpstream(ctx, source, args, label) {
  const result = await ctx.mcp.call(source, args);
  return assertUpstreamData(parseToolResult(result, label), label);
}

function parseCoordinatePair(latText, lonText) {
  const latitude = Number(latText);
  const longitude = Number(lonText);
  if (!Number.isFinite(latitude) || Math.abs(latitude) > 90) {
    throw fail('纬度超出范围', 'OBJECT_INVALID_REF');
  }
  if (!Number.isFinite(longitude) || Math.abs(longitude) > 180) {
    throw fail('经度超出范围', 'OBJECT_INVALID_REF');
  }
  return { latitude, longitude };
}

function isIsoDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function buildGeocodingLinks(place) {
  const latitude = place?.latitude;
  const longitude = place?.longitude;
  const validCoordinates =
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    Math.abs(latitude) <= 90 &&
    Math.abs(longitude) <= 180;
  if (!validCoordinates) return {};

  const point = `${latitude},${longitude}`;
  const label = place?.name || '该地点';
  return {
    forecast: {
      ref: `${ADAPTER_ID}@forecast=${point}`,
      text: `${label} 天气预报`,
    },
    weather_archive: {
      ref: `${ADAPTER_ID}@weather_archive=${point},2024-01-01,2024-01-07`,
      text: `${label} 历史天气（2024-01-01 至 2024-01-07）`,
    },
  };
}

async function resolveForecast(rest, ctx) {
  const match = COORD_PAIR_PATTERN.exec(rest);
  if (!match) {
    throw fail('天气预报地址格式应为 forecast=<纬度>,<经度>', 'OBJECT_INVALID_REF');
  }
  const coords = parseCoordinatePair(match[1], match[2]);
  const data = await callUpstream(
    ctx,
    SOURCE_FORECAST,
    {
      ...coords,
      hourly: ['temperature_2m', 'precipitation'],
      daily: ['temperature_2m_max', 'temperature_2m_min'],
      forecast_days: 2,
      timezone: 'auto',
    },
    '天气预报',
  );
  if (!data.hourly && !data.daily) {
    throw fail('天气预报响应缺少逐时或逐日数据', 'UPSTREAM_ERROR');
  }
  return { type: 'forecast', data };
}

async function resolveArchive(rest, ctx) {
  const match = ARCHIVE_PATTERN.exec(rest);
  if (!match) {
    throw fail(
      '历史天气地址格式应为 weather_archive=<纬度>,<经度>,<开始日期>,<结束日期>',
      'OBJECT_INVALID_REF',
    );
  }
  const coords = parseCoordinatePair(match[1], match[2]);
  const startDate = match[3];
  const endDate = match[4];
  if (!isIsoDate(startDate) || !isIsoDate(endDate)) {
    throw fail('日期无效，需使用 YYYY-MM-DD', 'OBJECT_INVALID_REF');
  }
  if (startDate > endDate) {
    throw fail('开始日期不能晚于结束日期', 'OBJECT_INVALID_REF');
  }

  const data = await callUpstream(
    ctx,
    SOURCE_ARCHIVE,
    {
      ...coords,
      start_date: startDate,
      end_date: endDate,
      hourly: ['temperature_2m', 'precipitation'],
    },
    '历史天气',
  );
  if (!data.hourly) {
    throw fail('历史天气响应缺少逐时数据', 'UPSTREAM_ERROR');
  }
  return { type: 'weather_archive', data };
}

async function resolveGeocoding(encodedQuery, ctx) {
  let query;
  try {
    query = decodeURIComponent(encodedQuery).trim();
  } catch {
    throw fail('地点查询编码无效', 'OBJECT_INVALID_REF');
  }
  if (!query) {
    throw fail('地点查询不能为空', 'OBJECT_INVALID_REF');
  }

  const raw = await callUpstream(ctx, SOURCE_GEOCODING, { name: query }, '地理编码');
  const results = Array.isArray(raw.results) ? raw.results : [];
  if (results.length === 0) {
    throw fail(`未找到地点：${query}`, 'OBJECT_NOT_FOUND');
  }

  return {
    type: 'geocoding',
    data: { ...raw, query },
    links: buildGeocodingLinks(results[0]),
  };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') {
    throw fail('地址格式无效', 'OBJECT_INVALID_REF');
  }
  const match = /^(forecast|weather_archive|geocoding)=(.+)$/.exec(address);
  if (!match) {
    throw fail('未知地址', 'OBJECT_INVALID_REF');
  }

  const [, type, rest] = match;
  if (type === 'forecast') return resolveForecast(rest, ctx);
  if (type === 'weather_archive') return resolveArchive(rest, ctx);
  return resolveGeocoding(rest, ctx);
}
