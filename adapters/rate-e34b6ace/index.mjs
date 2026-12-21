const SOURCE = Object.freeze({
  apiStatus: 'rate_e34b6ace_get_api_status',
  pairRate: 'rate_e34b6ace_get_pair_rate',
  latestRates: 'rate_e34b6ace_get_latest_rates',
  historicalRates: 'rate_e34b6ace_get_historical_rates',
  convertCurrency: 'rate_e34b6ace_convert_currency'
});

function fail(message, code) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function textFrom(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('');
}

function errorMessage(result) {
  const body = result?.structuredContent;
  const direct = body?.error?.message ?? body?.message ?? body?.error;
  if (typeof direct === 'string' && direct.trim()) return direct.trim();
  return textFrom(result).trim() || '上游工具调用失败';
}

function upstreamError(result) {
  const message = errorMessage(result);
  if (/RATE_API_KEY|api[\s_-]?key|unauthori[sz]ed|invalid key|\b401\b|feature_not_available|subscription|plan/i.test(message)) {
    return Object.assign(new Error(`Rate-API 凭据或套餐不可用：${message}`), {code: 'OBJECT_AUTH_REQUIRED'});
  }
  if (/not found|invalid currency|unsupported currency|unknown currency|\b404\b/i.test(message)) {
    return Object.assign(new Error(`Rate-API 未找到对应数据：${message}`), {code: 'OBJECT_NOT_FOUND'});
  }
  return Object.assign(new Error(`Rate-API 读取失败：${message}`), {code: 'OBJECT_UNAVAILABLE'});
}

function extractData(result) {
  if (result?.structuredContent != null) return result.structuredContent;
  const text = textFrom(result);
  if (!text) fail('上游返回空响应', 'OBJECT_UNAVAILABLE');
  try {
    return JSON.parse(text);
  } catch {
    return {text};
  }
}

async function callSource(ctx, source, args) {
  const result = await ctx.mcp.call(source, args);
  if (result?.isError) throw upstreamError(result);
  return extractData(result);
}

function isValidIsoDate(value) {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

const RESOLVERS = [
  {
    pattern: /^api-status=current$/,
    type: 'api-status',
    load: (match, ctx) => callSource(ctx, SOURCE.apiStatus, {})
  },
  {
    pattern: /^exchange-rate=([A-Za-z]{3})\/([A-Za-z]{3})$/,
    type: 'exchange-rate',
    load: (match, ctx) => callSource(ctx, SOURCE.pairRate, {
      from: match[1].toUpperCase(),
      to: match[2].toUpperCase()
    })
  },
  {
    pattern: /^latest-rates=([A-Za-z]{3})(?:\?symbols=([A-Za-z]{3}(?:,[A-Za-z]{3})*))?$/,
    type: 'latest-rates',
    load: (match, ctx) => {
      const args = {base: match[1].toUpperCase()};
      if (match[2]) args.symbols = match[2].toUpperCase();
      return callSource(ctx, SOURCE.latestRates, args);
    }
  },
  {
    pattern: /^historical-rates=(\d{4}-\d{2}-\d{2})$/,
    type: 'historical-rates',
    load: (match, ctx) => {
      if (!isValidIsoDate(match[1])) fail(`无效日期：${match[1]}`, 'OBJECT_INVALID_REF');
      return callSource(ctx, SOURCE.historicalRates, {date: match[1]});
    }
  },
  {
    pattern: /^currency-conversion=([A-Za-z]{3})\/([A-Za-z]{3})\/(\d+(?:\.\d+)?)$/,
    type: 'currency-conversion',
    load: (match, ctx) => {
      const amount = Number(match[3]);
      if (!Number.isFinite(amount) || amount <= 0) {
        fail('换算金额必须为正数', 'OBJECT_INVALID_REF');
      }
      return callSource(ctx, SOURCE.convertCurrency, {
        from: match[1].toUpperCase(),
        to: match[2].toUpperCase(),
        amount
      });
    }
  }
];

export async function resolve(address, {signal, version}, ctx) {
  if (typeof address !== 'string') fail('地址必须为字符串', 'OBJECT_INVALID_REF');
  for (const resolver of RESOLVERS) {
    const match = resolver.pattern.exec(address);
    if (!match) continue;
    const data = await resolver.load(match, ctx);
    return {type: resolver.type, data};
  }
  fail(`未知地址：${address}`, 'OBJECT_INVALID_REF');
}
