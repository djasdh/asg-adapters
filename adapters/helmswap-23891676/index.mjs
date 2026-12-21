const SOURCE_PRICE = 'helmswap_23891676_price';
const SOURCE_TREND = 'helmswap_23891676_trend';

const CHAIN_RE = /^[a-z0-9][a-z0-9-]*$/;
const TOKEN_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function failure(code, message) {
  return Object.assign(new Error(message), { code });
}

function invalid(message) {
  return failure('OBJECT_INVALID_REF', message);
}

function splitAddress(address) {
  if (typeof address !== 'string') throw invalid('对象地址必须是字符串');
  const pos = address.indexOf('=');
  if (pos <= 0 || pos === address.length - 1) {
    throw invalid('对象地址格式应为 <类型>=<标识>');
  }
  return { type: address.slice(0, pos), value: address.slice(pos + 1) };
}

function parsePriceRef(value) {
  const parts = value.split(':');
  if (
    parts.length !== 2 ||
    !CHAIN_RE.test(parts[0].toLowerCase()) ||
    !TOKEN_RE.test(parts[1])
  ) {
    throw invalid('价格地址格式应为 <chain>:<token>');
  }
  return { chain: parts[0].toLowerCase(), token: parts[1] };
}

function parseTrendRef(value) {
  const chain = value.toLowerCase();
  if (!CHAIN_RE.test(chain)) throw invalid('趋势地址格式应为 <chain>');
  return chain;
}

function collectErrorText(result) {
  if (!Array.isArray(result?.content)) return '上游工具返回错误';
  const text = result.content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text.trim())
    .filter(Boolean)
    .join(' ');
  return text || '上游工具返回错误';
}

function upstreamFailure(message) {
  const brief = message.slice(0, 500);
  if (/not[\s_-]*found|no\s+token|unknown\s+token|未找到|不存在/i.test(brief)) {
    return failure('OBJECT_NOT_FOUND', brief);
  }
  return failure('UPSTREAM_ERROR', brief);
}

function callFailure(error) {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return failure('UPSTREAM_UNAVAILABLE', message || '上游调用失败');
}

function parseText(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw failure('UPSTREAM_INVALID_RESPONSE', '上游响应不是有效 JSON');
  }
}

function extractData(result) {
  if (result && typeof result === 'object' && result.structuredContent != null) {
    return result.structuredContent;
  }
  const text = Array.isArray(result?.content)
    ? result.content.find(
        (part) => part?.type === 'text' && typeof part.text === 'string',
      )?.text
    : undefined;
  if (!text) {
    throw failure('UPSTREAM_INVALID_RESPONSE', '上游响应缺少结构化数据');
  }
  return parseText(text);
}

async function callSource(ctx, source, args) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    throw callFailure(error);
  }
  if (result?.isError) throw upstreamFailure(collectErrorText(result));
  return extractData(result);
}

function priceData(data) {
  if (data == null) throw failure('OBJECT_NOT_FOUND', '未找到该代币的价格数据');
  if (typeof data !== 'object' || Array.isArray(data)) {
    throw failure('UPSTREAM_INVALID_RESPONSE', '价格响应格式无效');
  }
  if (Object.keys(data).length === 0) {
    throw failure('OBJECT_NOT_FOUND', '未找到该代币的价格数据');
  }
  return data;
}

function trendData(data, chain) {
  if (Array.isArray(data)) return { chain, items: data };
  if (
    data == null ||
    typeof data !== 'object' ||
    Object.keys(data).length === 0
  ) {
    throw failure('OBJECT_NOT_FOUND', '该链暂无趋势数据');
  }
  return data;
}

async function resolvePrice(value, ctx) {
  const { chain, token } = parsePriceRef(value);
  const data = await callSource(ctx, SOURCE_PRICE, { chain, token });
  return { type: 'price', data: priceData(data) };
}

async function resolveTrend(value, ctx) {
  const chain = parseTrendRef(value);
  const data = await callSource(ctx, SOURCE_TREND, { chain });
  return { type: 'trend', data: trendData(data, chain) };
}

export async function resolve(address, options, ctx) {
  const { type, value } = splitAddress(address);
  if (type === 'price') return resolvePrice(value, ctx);
  if (type === 'trend') return resolveTrend(value, ctx);
  throw invalid(`未知对象类型：${type}`);
}
