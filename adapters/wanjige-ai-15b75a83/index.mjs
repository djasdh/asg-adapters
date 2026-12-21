const WEATHER_TOOL = 'qj_weather_now_cn_c195';
const TAX_TOOL = 'qj_tax_calc';
const SOURCE = 'wanjige_call';

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function textOf(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function upstreamError(result) {
  const message = textOf(result) || '万机阁上游工具返回错误';
  const short = message.slice(0, 300);
  if (/401|403|unauthor|api[\s_-]?key|invalid key|积分|额度/i.test(short)) {
    return fail(short, 'OBJECT_AUTH_REQUIRED');
  }
  return fail(short, 'OBJECT_UPSTREAM_ERROR');
}

function decodePayload(result) {
  if (!result || typeof result !== 'object') {
    throw fail('万机阁返回了无法识别的结果', 'OBJECT_UPSTREAM_ERROR');
  }
  if (result.isError) throw upstreamError(result);
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = textOf(result);
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function invoke(ctx, tool, args) {
  const result = await ctx.mcp.call(SOURCE, { tool, args });
  return decodePayload(result);
}

function parseAddress(address) {
  if (address === 'weather=guangzhou') return { type: 'weather' };
  const tax = /^tax=([1-9]\d{0,8})$/.exec(address);
  if (tax) return { type: 'tax', salary: Number(tax[1]) };
  throw fail('未知地址；支持 weather=guangzhou 或 tax=<正整数月薪>', 'OBJECT_INVALID_REF');
}

export async function resolve(address, _options, ctx) {
  const target = parseAddress(address);
  if (target.type === 'weather') {
    return { type: 'weather', data: await invoke(ctx, WEATHER_TOOL, {}) };
  }
  const data = await invoke(ctx, TAX_TOOL, { monthly_salary: target.salary });
  return { type: 'tax', data };
}
