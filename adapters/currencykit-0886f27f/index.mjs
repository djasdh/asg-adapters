const ADAPTER_ID = 'currencykit-0886f27f';
const OBJECT_TYPE = 'exchange-rate';
const MIN_DATE = '1999-01-04';
const REF_RE = /^exchange-rate=([A-Za-z]{3}):([A-Za-z]{3})(?::(\d{4}-\d{2}-\d{2}))?$/;

function fail(code, message, cause) {
  const error = new Error(message);
  error.code = code;
  if (cause) error.cause = cause;
  return error;
}

function isCalendarDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function parseAddress(address) {
  const match = REF_RE.exec(typeof address === 'string' ? address.trim() : '');
  if (!match) {
    throw fail('OBJECT_INVALID_REF', '地址格式应为 exchange-rate=<BASE>:<QUOTE>[:YYYY-MM-DD]');
  }
  const base = match[1].toUpperCase();
  const quote = match[2].toUpperCase();
  const date = match[3];
  if (base === quote) {
    throw fail('OBJECT_INVALID_REF', '基准货币与报价货币不能相同');
  }
  if (date && (!isCalendarDate(date) || date < MIN_DATE)) {
    throw fail('OBJECT_INVALID_REF', `日期必须是 ${MIN_DATE} 或之后的有效 YYYY-MM-DD`);
  }
  return { base, quote, date };
}

function detailOf(result) {
  if (!result) return '';
  if (typeof result === 'string') return result.slice(0, 1000);
  if (!Array.isArray(result.content)) return '';
  return result.content
    .filter((item) => item && item.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join(' ')
    .slice(0, 1000);
}

function classify(detail) {
  const text = typeof detail === 'string' ? detail : '';
  if (/\b(?:401|403)\b|unauthori[sz]ed|forbidden|rapidapi|api key/i.test(text)) {
    return fail('OBJECT_AUTH_REQUIRED', 'CurrencyKit 需要有效的 RapidAPI 订阅密钥（CURRENCYKIT_RAPIDAPI_KEY）');
  }
  if (/not available for this date|not found|no ecb reference rate/i.test(text)) {
    return fail('OBJECT_NOT_FOUND', '该日期或货币对没有可用的 ECB 参考汇率');
  }
  if (/unsupported|invalid|must be|is required|not available/i.test(text)) {
    return fail('OBJECT_INVALID_REF', `CurrencyKit 拒绝了请求参数${text ? `：${text}` : ''}`);
  }
  return fail('OBJECT_UPSTREAM_ERROR', `CurrencyKit 上游读取失败${text ? `：${text}` : ''}`);
}

function payloadOf(result) {
  if (result && result.structuredContent && typeof result.structuredContent === 'object' && !Array.isArray(result.structuredContent)) {
    return result.structuredContent;
  }
  const detail = detailOf(result);
  if (!detail) throw fail('OBJECT_UPSTREAM_ERROR', 'CurrencyKit 上游返回了空响应');
  try {
    const parsed = JSON.parse(detail);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch {
    // Fall through to the explicit error below.
  }
  throw fail('OBJECT_UPSTREAM_ERROR', 'CurrencyKit 上游响应不是可解析的 JSON');
}

async function callUpstream(ctx, tool, args) {
  if (!ctx || !ctx.mcp || typeof ctx.mcp.call !== 'function') {
    throw fail('OBJECT_UPSTREAM_ERROR', '运行环境未提供 ctx.mcp.call');
  }
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (cause) {
    throw classify(cause && cause.message ? cause.message : String(cause || ''));
  }
  if (result && result.isError) throw classify(detailOf(result));
  return payloadOf(result);
}

function buildObject(payload, base, quote) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw fail('OBJECT_UPSTREAM_ERROR', 'CurrencyKit 返回的响应结构无效');
  }
  const actualBase = typeof payload.base === 'string' ? payload.base.toUpperCase() : '';
  if (actualBase !== base) {
    throw fail('OBJECT_UPSTREAM_ERROR', 'CurrencyKit 返回的基准货币与请求不一致');
  }
  if (!payload.rates || typeof payload.rates !== 'object' || Array.isArray(payload.rates)) {
    throw fail('OBJECT_UPSTREAM_ERROR', 'CurrencyKit 响应缺少 rates 对象');
  }
  const rate = payload.rates[quote];
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) {
    throw fail('OBJECT_NOT_FOUND', `CurrencyKit 未返回 ${base}/${quote} 的汇率`);
  }
  const date = typeof payload.date === 'string' ? payload.date : '';
  if (!isCalendarDate(date)) {
    throw fail('OBJECT_UPSTREAM_ERROR', 'CurrencyKit 返回的汇率日期无效');
  }
  const data = {
    base: actualBase,
    quote,
    rate,
    date,
    source: typeof payload.source === 'string' ? payload.source : null,
    note: typeof payload.note === 'string' ? payload.note : null
  };
  if (typeof payload.requested_date === 'string') {
    data.requestedDate = payload.requested_date;
  }
  return { type: OBJECT_TYPE, data };
}

export async function resolve(address, _options, ctx) {
  const { base, quote, date } = parseAddress(address);
  const args = { base, symbols: quote };
  const payload = date
    ? await callUpstream(ctx, 'currencykit_historical', { ...args, date })
    : await callUpstream(ctx, 'currencykit_latest', args);

  const object = buildObject(payload, base, quote);
  if (date) {
    object.links = {
      latest: {
        ref: `${ADAPTER_ID}@${OBJECT_TYPE}=${base}:${quote}`,
        text: `${base}/${quote} 最新 ECB 参考汇率`
      }
    };
  }
  return object;
}
