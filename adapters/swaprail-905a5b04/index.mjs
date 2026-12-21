const TOOL = 'swaprail_swap_quote';
const NATIVE = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE';
const CHAINS = new Set([
  'base',
  'arbitrum',
  'ethereum',
  'optimism',
  'polygon',
  'bsc',
  'avalanche',
  'linea',
  'scroll',
  'zksync',
]);

function invalid(message = '无效的报价地址') {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isPositiveIntString(value) {
  return typeof value === 'string' && /^[0-9]+$/.test(value) && !/^0+$/.test(value);
}

function parseToken(raw) {
  if (/^0x[0-9a-fA-F]{40}$/.test(raw)) return raw;
  if (/^(native|eth)$/i.test(raw)) return NATIVE;
  throw invalid('token 必须是 0x 地址、native 或 eth');
}

function parseAddress(address) {
  const match = /^quote=([^:]+):([^:]+):([^:]+):([^:]+)$/.exec(String(address));
  if (!match) throw invalid();
  const chain = match[1].toLowerCase();
  if (!CHAINS.has(chain)) throw invalid('不支持的链');
  const amountIn = match[4];
  if (!isPositiveIntString(amountIn)) throw invalid('amountIn 必须是正整数字符串');
  return {
    chain,
    tokenIn: parseToken(match[2]),
    tokenOut: parseToken(match[3]),
    amountIn,
  };
}

function firstText(result) {
  if (!Array.isArray(result?.content)) return '';
  const item = result.content.find(
    (entry) => entry?.type === 'text' && typeof entry.text === 'string',
  );
  return item ? item.text : '';
}

function errorText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((entry) => entry?.type === 'text' && typeof entry.text === 'string')
    .map((entry) => entry.text)
    .join(' ')
    .trim();
}

function parseToolResult(result) {
  if (result?.isError) {
    const detail = errorText(result);
    throw Object.assign(new Error(detail || 'SwapRail 报价失败'), {
      code: 'OBJECT_NOT_FOUND',
    });
  }
  if (isRecord(result?.structuredContent)) return result.structuredContent;
  const text = firstText(result);
  if (!text) throw new Error('SwapRail 返回了空结果');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('SwapRail 返回了非 JSON 结果');
  }
}

function sameText(a, b, fold = false) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  return fold ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function assertMatch(data, request) {
  const checks = [
    sameText(data.chain, request.chain, true),
    sameText(String(data.amountIn), request.amountIn),
    isPositiveIntString(data.amountOut),
    sameText(data.tokenIn, request.tokenIn, true),
    sameText(data.tokenOut, request.tokenOut, true),
  ];
  if (!checks.every(Boolean)) throw new Error('SwapRail 报价结果与请求不匹配');
}

function assertQuote(data, request) {
  if (!isRecord(data)) throw new Error('SwapRail 返回了无效的报价');
  assertMatch(data, request);
  return data;
}

export async function resolve(address, _options, ctx) {
  const request = parseAddress(address);
  const raw = await ctx.mcp.call(TOOL, request);
  const data = assertQuote(parseToolResult(raw), request);
  return { type: 'quote', data };
}
