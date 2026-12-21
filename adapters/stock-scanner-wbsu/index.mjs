const ADAPTER_ID = 'stock-scanner-wbsu';
const SOURCE_KEY = 'stock_scanner_wbsu_price';
const REF_PATTERN = /^price=(A|HK|US|ETF|LOF):([A-Za-z0-9][A-Za-z0-9._-]{0,19})$/i;

function upstreamError(message, fallbackCode) {
  const text = String(message || '上游调用失败');
  let code = fallbackCode;
  if (/auth|unauthor|forbidden|api[\s_-]?key|401|403|鉴权|权限|密钥/i.test(text)) {
    code = 'OBJECT_AUTH_REQUIRED';
  } else if (/不存在|为空|未找到|not found|empty|invalid stock|无效/i.test(text)) {
    code = 'OBJECT_NOT_FOUND';
  }
  return Object.assign(new Error(text), code ? { code } : {});
}

function parseAddress(address) {
  const match = REF_PATTERN.exec(address);
  if (!match) {
    throw Object.assign(
      new Error('未知地址，格式应为 price=<市场>:<代码>，市场支持 A、HK、US、ETF、LOF，例如 price=A:600795'),
      { code: 'OBJECT_INVALID_REF' }
    );
  }
  const market = match[1].toUpperCase();
  const code = match[2].toUpperCase();
  return { market, code };
}

function firstText(result) {
  if (!Array.isArray(result.content)) return '';
  const item = result.content.find((entry) => entry && entry.type === 'text' && typeof entry.text === 'string');
  return item ? item.text : '';
}

function decodeResult(result) {
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = firstText(result).trim();
  if (!text) throw upstreamError('上游未返回内容');
  try {
    return JSON.parse(text);
  } catch {
    throw upstreamError('上游返回内容不是合法 JSON');
  }
}

function assertPrice(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw upstreamError('上游返回的价格数据不是对象');
  }
  if (data.error != null && data.error !== '') {
    const message = typeof data.error === 'string' ? data.error : JSON.stringify(data.error);
    throw upstreamError(message);
  }
  if (data.status === 'error') {
    throw upstreamError('上游返回错误状态');
  }
  return data;
}

export async function resolve(address, _options, ctx) {
  const { market, code } = parseAddress(address);
  const result = await ctx.mcp.call(SOURCE_KEY, {
    stock_code: code,
    market_type: market
  });
  if (result.isError) {
    throw upstreamError(firstText(result) || '上游工具调用失败');
  }
  const data = assertPrice(decodeResult(result));
  return { type: 'price', data };
}
