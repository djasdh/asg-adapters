const ADAPTER = 'rblvnt-agents-8d52bb7f';

function fail(message, code = 'UPSTREAM_ERROR') {
  return Object.assign(new Error(message), {code});
}

function parseText(content) {
  const part = Array.isArray(content) && content.find((item) => item?.type === 'text');
  if (typeof part?.text !== 'string') return null;
  try {
    return JSON.parse(part.text);
  } catch {
    throw fail('上游返回的文本内容不是有效 JSON', 'UPSTREAM_INVALID_RESPONSE');
  }
}

async function readPayload(result) {
  if (!result || result.isError) {
    throw fail('上游工具返回错误');
  }
  const data = result.structuredContent ?? parseText(result.content);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw fail('上游返回的数据格式无效', 'UPSTREAM_INVALID_RESPONSE');
  }
  return data;
}

function callFor(type, address) {
  if (type === 'reading' && address === 'bitcoin-cycle') {
    return {tool: 'rblvnt_bitcoin_cycle', args: {}};
  }
  if (type === 'meter' && address === 'fourth-turning') {
    return {tool: 'rblvnt_apocalypse_meter', args: {}};
  }
  if (type === 'market' && /^(cash|futures)$/.test(address)) {
    return {tool: 'rblvnt_market_snapshot', args: {market: address}};
  }
  return null;
}

export async function resolve(fullAddress, _context, ctx) {
  const prefix = `${ADAPTER}@`;
  const body = fullAddress.startsWith(prefix) ? fullAddress.slice(prefix.length) : '';
  const match = /^(reading|market|meter)=([^@]+)$/.exec(body);
  const target = match && callFor(match[1], match[2]);
  if (!target) {
    throw fail('未知地址', 'OBJECT_INVALID_REF');
  }
  const result = await ctx.mcp.call(target.tool, target.args);
  const data = await readPayload(result);
  return {type: match[1], data};
}
