const SOURCES = Object.freeze({
  market_indices: 'bkar_market_indices',
  funding_heatmap: 'bkar_funding_heatmap',
  funding_arbitrage: 'bkar_funding_arbitrage',
  pressure_scores: 'bkar_pressure_scores',
  top_movers: 'bkar_top_movers',
  liquidations: 'bkar_liquidations',
  liquidation_leaderboard: 'bkar_liquidation_leaderboard',
  insurance_funds: 'bkar_insurance_funds',
});

function invalidRef() {
  return Object.assign(
    new Error('未知的 crypto 数据板；可用: ' + Object.keys(SOURCES).join(', ')),
    { code: 'OBJECT_INVALID_REF' },
  );
}

function errorText(result) {
  const parts = (result?.content ?? [])
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text);
  return parts.join(' ').replace(/\s+/g, ' ').trim().slice(0, 500);
}

function resultPayload(result) {
  if (result?.structuredContent != null) return result.structuredContent;
  const text = (result?.content ?? []).find(
    (block) => block?.type === 'text' && typeof block.text === 'string',
  )?.text;
  if (typeof text !== 'string' || !text.trim()) throw new Error('上游返回为空');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游返回不是合法 JSON');
  }
}

function ensureResult(result) {
  if (result?.isError) {
    const message = errorText(result) || '上游工具返回错误';
    if (/api[_ -]?key|unauthor|forbidden|invalid key|missing key|\b401\b|\b403\b/i.test(message)) {
      throw Object.assign(
        new Error('需要有效的 ByKaranteli 账户密钥（BYKARANTELI_API_KEY）：' + message),
        { code: 'OBJECT_AUTH_REQUIRED' },
      );
    }
    throw new Error('上游读取失败：' + message);
  }
  const data = resultPayload(result);
  if (data === null || typeof data !== 'object') throw new Error('上游返回结构异常');
  return data;
}

export async function resolve(address, context, ctx) {
  const match = /^crypto=([a-z_]+)$/.exec(address);
  const source = match && SOURCES[match[1]];
  if (!source) throw invalidRef();
  const result = await ctx.mcp.call(source, {});
  return { type: 'crypto', data: ensureResult(result) };
}
