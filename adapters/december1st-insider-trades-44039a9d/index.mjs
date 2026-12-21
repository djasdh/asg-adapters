const ADAPTER_ID = 'december1st-insider-trades-44039a9d';
const TOOL = 'insider_trades';
const REF_RE = /^stock=([A-Za-z][A-Za-z0-9.-]{0,9})$/;
const AUTH_RE = /x402|usdc|payment|402|unauthor|api[ _-]?key|credential|forbidden/i;
const NOT_FOUND_RE = /not found|no (insider )?(trades?|data|filings?)|unknown (ticker|symbol)|invalid (ticker|symbol)/i;

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function parseAddress(address) {
  const match = REF_RE.exec(address);
  if (!match) throw fail('未知地址，应为 stock=<美股代码>', 'OBJECT_INVALID_REF');
  return match[1].toUpperCase();
}

function errorText(result) {
  const parts = (result?.content ?? []).map((c) => (typeof c?.text === 'string' ? c.text : ''));
  return parts.join(' ').trim();
}

function classifyError(result) {
  const text = errorText(result) || '上游返回错误';
  if (AUTH_RE.test(text)) return fail(`上游需要支付或授权：${text}`, 'OBJECT_AUTH_REQUIRED');
  if (NOT_FOUND_RE.test(text)) return fail(`未找到该股票的内部人交易数据：${text}`, 'OBJECT_NOT_FOUND');
  return fail(`上游读取失败：${text}`, 'OBJECT_UPSTREAM_ERROR');
}

function extractPayload(result) {
  if (result.structuredContent != null) return result.structuredContent;
  const raw = result?.content?.[0]?.text;
  if (typeof raw !== 'string' || raw.trim() === '') throw fail('上游响应为空', 'OBJECT_UPSTREAM_ERROR');
  return JSON.parse(raw);
}

function normalizeError(error) {
  if (typeof error?.code === 'string' && error.code.startsWith('OBJECT_')) return error;
  const message = String(error?.message ?? error);
  if (AUTH_RE.test(message)) return fail(`上游需要支付或授权：${message}`, 'OBJECT_AUTH_REQUIRED');
  return fail(`上游读取失败：${message}`, 'OBJECT_UPSTREAM_ERROR');
}

async function fetchInsiderTrades(ticker, ctx) {
  try {
    const result = await ctx.mcp.call(TOOL, { ticker });
    if (!result) throw fail('上游无响应', 'OBJECT_UPSTREAM_ERROR');
    if (result.isError) throw classifyError(result);
    const data = extractPayload(result);
    if (data === null || typeof data !== 'object' || Array.isArray(data)) {
      throw fail('上游响应不是对象', 'OBJECT_UPSTREAM_ERROR');
    }
    return data;
  } catch (error) {
    throw normalizeError(error);
  }
}

export async function resolve(address, { signal, version }, ctx) {
  const ticker = parseAddress(address);
  const data = await fetchInsiderTrades(ticker, ctx);
  return { type: 'stock', data };
}

export { ADAPTER_ID };
