const QUOTE_SOURCE = 'ste_quote_be8143c2';
const EARNINGS_SOURCE = 'ste_earnings_be8143c2';
const REF_PATTERN = /^(stock|etf|earnings)=([A-Za-z][A-Za-z0-9.-]{0,14})$/;

function invalidRef(address) {
  return Object.assign(new Error(`无法识别的对象地址：${String(address)}`), {
    code: 'OBJECT_INVALID_REF'
  });
}

function invalidResponse(symbol) {
  return Object.assign(new Error(`上游未返回 ${symbol} 的有效数据`), {
    code: 'OBJECT_INVALID_RESPONSE'
  });
}

function textOf(result) {
  const content = result && result.content;
  if (!Array.isArray(content)) return '';
  const part = content.find((item) => item && item.type === 'text' && typeof item.text === 'string');
  return part ? part.text : '';
}

function upstreamFailure(result, symbol) {
  const detail = textOf(result).trim().slice(0, 300) || '未返回错误详情';
  let code = 'OBJECT_UPSTREAM_ERROR';
  if (/unauthori[sz]ed|auth(?:entication)?|forbidden|api[_ -]?key|\b401\b|\b403\b/i.test(detail)) {
    code = 'OBJECT_AUTH_REQUIRED';
  } else if (/not found|no data|unknown symbol|invalid symbol|\b404\b/i.test(detail)) {
    code = 'OBJECT_NOT_FOUND';
  }
  return Object.assign(new Error(`上游读取 ${symbol} 失败：${detail}`), { code });
}

function payloadOf(result, symbol) {
  if (!result || typeof result !== 'object') throw invalidResponse(symbol);
  if (result.isError) throw upstreamFailure(result, symbol);

  const structured = result.structuredContent;
  if (structured && typeof structured === 'object' && Object.keys(structured).length > 0) {
    return structured;
  }

  const text = textOf(result).trim();
  if (!text) throw invalidResponse(symbol);
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function withSymbol(payload, symbol) {
  if (Array.isArray(payload)) return { symbol, items: payload };
  if (payload && typeof payload === 'object') return { ...payload, symbol };
  if (typeof payload === 'string' && payload.trim()) return { symbol, summary: payload.trim() };
  throw invalidResponse(symbol);
}

async function fetchSymbol(source, symbol, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(source, { symbol });
  } catch (error) {
    if (error && typeof error.code === 'string') throw error;
    const detail = error && error.message ? error.message : '未知错误';
    throw Object.assign(new Error(`调用上游失败：${detail}`), { code: 'OBJECT_UPSTREAM_ERROR' });
  }
  return withSymbol(payloadOf(result, symbol), symbol);
}

export async function resolve(address, _options, ctx) {
  const match = REF_PATTERN.exec(typeof address === 'string' ? address : '');
  if (!match) throw invalidRef(address);

  const kind = match[1];
  const symbol = match[2].toUpperCase();
  const source = kind === 'earnings' ? EARNINGS_SOURCE : QUOTE_SOURCE;
  const data = await fetchSymbol(source, symbol, ctx);
  return { type: kind, data };
}
