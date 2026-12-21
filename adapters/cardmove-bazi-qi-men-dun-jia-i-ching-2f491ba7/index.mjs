const HEXAGRAM_RE = /^(?:[1-9]|[1-5][0-9]|6[0-4])$/;

const SOURCE = {
  hexagram: 'cardmove_bazi_lookup_iching_hexagram',
  almanac: 'cardmove_bazi_get_chinese_almanac',
  benchmark: 'cardmove_bazi_verify_bazi_test_vectors',
};

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function resultText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function errorCodeFor(message) {
  if (/unauthori[sz]ed|forbidden|invalid[ _-]?(api[ _-]?)?(key|token)|401|403/i.test(message)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/not found|no such|不存在|未找到/i.test(message)) return 'OBJECT_NOT_FOUND';
  return 'UPSTREAM_ERROR';
}

function extractData(result) {
  if (result?.isError) {
    const message = resultText(result) || 'CardMove 上游工具返回错误';
    throw Object.assign(new Error(message), { code: errorCodeFor(message) });
  }
  const structured = result?.structuredContent;
  if (structured !== undefined && structured !== null) return structured;
  const text = resultText(result);
  if (!text) {
    throw Object.assign(new Error('CardMove 上游返回空结果'), { code: 'UPSTREAM_EMPTY_RESULT' });
  }
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function callSource(ctx, source, args) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    const message = error?.message ?? '未知错误';
    throw Object.assign(new Error(`CardMove 上游调用失败: ${message}`), { code: 'UPSTREAM_ERROR' });
  }
  return extractData(result);
}

function isIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function parseHexagram(value) {
  if (!HEXAGRAM_RE.test(value)) throw invalidRef('hexagram 必须为 1–64 的整数');
  return Number(value);
}

function parseAlmanac(value) {
  if (!isIsoDate(value)) throw invalidRef('almanac 必须为 YYYY-MM-DD 格式的有效公历日期');
  return value;
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw invalidRef('对象地址必须为字符串');

  if (address.startsWith('hexagram=')) {
    const number = parseHexagram(address.slice('hexagram='.length));
    const data = await callSource(ctx, SOURCE.hexagram, { number });
    return { type: 'iching_hexagram', data };
  }

  if (address.startsWith('almanac=')) {
    const date = parseAlmanac(address.slice('almanac='.length));
    const data = await callSource(ctx, SOURCE.almanac, { date });
    return { type: 'almanac', data };
  }

  if (address === 'benchmark=22') {
    const data = await callSource(ctx, SOURCE.benchmark, {});
    return { type: 'bazi_benchmark', data };
  }

  throw invalidRef('未知的 CardMove 对象地址');
}
