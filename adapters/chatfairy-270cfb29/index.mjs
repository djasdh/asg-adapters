const ADAPTER_ID = 'chatfairy-270cfb29';
const TOOL_NAME = 'estimate_whatsapp_cost';
const REF_PATTERN = /^whatsapp-market=([A-Z]{2})$/;
const SUPPORTED_CODES = new Set(['SG', 'MY', 'HK', 'ID', 'IN', 'GB', 'US', 'CA']);

function readUpstreamData(result) {
  if (!result || result.isError) throw new Error('上游读取失败');
  const data = result.structuredContent ?? JSON.parse(result.content[0].text);
  const valid = data && typeof data === 'object'
    && typeof data.market === 'string'
    && typeof data.currency === 'string'
    && typeof data.rates_effective === 'string'
    && typeof data.rates_read_on === 'string'
    && typeof data.source === 'string';
  if (!valid) throw new Error('上游返回格式不符合市场对象');
  return data;
}

export async function resolve(address, { signal, version }, ctx) {
  const match = REF_PATTERN.exec(address);
  if (!match || !SUPPORTED_CODES.has(match[1])) {
    throw Object.assign(new Error(`未知或不支持的市场地址，请使用 ${ADAPTER_ID}@whatsapp-market=SG 等格式`), { code: 'OBJECT_INVALID_REF' });
  }
  // 零消息量只用于读取市场、币种和费率元数据，不构成费用报价。
  const result = await ctx.mcp.call(TOOL_NAME, { country: match[1] });
  return { type: 'whatsapp-market', data: readUpstreamData(result) };
}
