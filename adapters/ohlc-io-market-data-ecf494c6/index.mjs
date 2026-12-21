const REF_PATTERN = /^candle=([A-Za-z0-9.:_-]+)\/(\d{4}-\d{2}-\d{2})\/(\d{4}-\d{2}-\d{2})$/;
const AUTH_HINT = /401|403|unauthori[sz]ed|forbidden|invalid[_\s-]?token|api[_\s-]?key|oauth|mcp-not-entitled/i;

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function parseAddress(address) {
  const match = REF_PATTERN.exec(address);
  if (!match) throw invalidRef('K 线地址格式无效，应为 candle=<交易所:代码>/<起始日>/<结束日>');
  const [, symbol, from, to] = match;
  if (from > to) throw invalidRef('起始日期不能晚于结束日期');
  return { symbol, from, to };
}

function readText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('\n');
}

function toToolError(result) {
  const raw = readText(result) || 'OHLC.io 工具调用失败';
  if (AUTH_HINT.test(raw)) {
    return Object.assign(new Error('OHLC.io 需要有效的 API Key 或 OAuth 授权，且当前套餐需包含 MCP 访问（当前返回：' + raw.slice(0, 200) + '）'), { code: 'OBJECT_AUTH_REQUIRED' });
  }
  return new Error('OHLC.io 返回错误：' + raw.slice(0, 200));
}

function extractPayload(result) {
  if (result.structuredContent != null) return result.structuredContent;
  const text = readText(result).trim();
  if (!text) throw new Error('OHLC.io 响应缺少数据');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('OHLC.io 响应不是有效的 JSON 数据');
  }
}

function extractBars(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === 'object') {
    for (const key of ['data', 'prices', 'bars', 'results']) {
      if (Array.isArray(payload[key])) return payload[key];
    }
    return payload;
  }
  throw new Error('OHLC.io 响应结构无法识别');
}

export async function resolve(address, _options, ctx) {
  const { symbol, from, to } = parseAddress(address);
  let result;
  try {
    result = await ctx.mcp.call('get_eod_prices', { symbol, from, to });
  } catch (error) {
    const message = String(error?.message || error);
    if (AUTH_HINT.test(message)) {
      throw Object.assign(new Error('OHLC.io 授权失败：' + message), { code: 'OBJECT_AUTH_REQUIRED' });
    }
    throw new Error('OHLC.io 调用失败：' + message);
  }
  if (result?.isError) throw toToolError(result);
  const bars = extractBars(extractPayload(result));
  return {
    type: 'candle',
    data: { symbol, from, to, bars }
  };
}
