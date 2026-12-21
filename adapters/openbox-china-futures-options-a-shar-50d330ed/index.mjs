const SOURCE_KEY = 'openbox_cn_rt_quotes_50d330ed';
const REF_PATTERN = /^price=([^\s@]{1,80})$/;

const AUTH_PATTERN = /(401|403|unauthori[sz]ed|forbidden|invalid.{0,16}token|missing.{0,16}token|bearer|member_required|membership|api key)/i;
const RATE_PATTERN = /(429|rate limit|too many requests|quota|限流|配额)/i;
const NOT_FOUND_PATTERN = /(not found|no data|unknown (symbol|contract|instrument)|invalid (symbol|contract|instrument)|不存在|未找到|无数据)/i;

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function failure(message, cause) {
  const error = new Error(message);
  error.code = classify(message);
  if (cause !== undefined) error.cause = cause;
  return error;
}

function classify(message) {
  if (AUTH_PATTERN.test(message)) return 'OBJECT_AUTH_REQUIRED';
  if (RATE_PATTERN.test(message)) return 'OBJECT_RATE_LIMITED';
  if (NOT_FOUND_PATTERN.test(message)) return 'OBJECT_NOT_FOUND';
  return 'OBJECT_UPSTREAM_ERROR';
}

function textOf(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const part = content.find((item) => item && item.type === 'text' && typeof item.text === 'string');
  return part ? part.text : '';
}

function upstreamFailure(result) {
  let detail = textOf(result).trim();
  if (!detail && result?.structuredContent !== undefined) {
    detail = JSON.stringify(result.structuredContent);
  }
  if (!detail) detail = '上游返回未知错误';
  return failure(`OpenBox 读取失败：${detail.slice(0, 300)}`);
}

function parseResult(result) {
  if (result?.isError === true) throw upstreamFailure(result);

  const structured = result?.structuredContent;
  if (isObject(structured) && Object.keys(structured).length > 0) return structured;

  const text = textOf(result).trim();
  if (!text) throw failure('OpenBox 未返回行情数据');

  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw failure('OpenBox 返回的行情文本不是有效 JSON', error);
  }
  if (!isObject(data) || Object.keys(data).length === 0) {
    throw failure('OpenBox 未返回有效行情对象');
  }
  return data;
}

function callFailure(error) {
  if (error && typeof error.code === 'string' && error.code.startsWith('OBJECT_')) {
    return error;
  }
  return failure(error?.message || String(error), error);
}

export async function resolve(address, options, ctx) {
  const match = REF_PATTERN.exec(typeof address === 'string' ? address : '');
  if (!match) {
    const error = new Error('地址格式应为 price=<标的代码>');
    error.code = 'OBJECT_INVALID_REF';
    throw error;
  }

  if (options?.signal?.aborted) {
    const error = new Error('请求已取消');
    error.code = 'OBJECT_ABORTED';
    throw error;
  }

  let raw;
  try {
    raw = await ctx.mcp.call(SOURCE_KEY, { symbol: match[1] });
  } catch (error) {
    throw callFailure(error);
  }

  return { type: 'price', data: parseResult(raw) };
}
