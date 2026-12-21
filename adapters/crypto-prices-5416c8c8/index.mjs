const CRYPTO_RE = /^crypto=([A-Za-z0-9][A-Za-z0-9-]*)\/([A-Za-z]{3})$/;
const TRENDING_RE = /^trending=now$/;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function textOf(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  const textPart = parts.find((part) => part && part.type === 'text' && typeof part.text === 'string');
  return textPart ? textPart.text : '';
}

function parsePayload(result) {
  if (result && result.structuredContent != null) return result.structuredContent;
  const text = textOf(result);
  if (!text) throw fail('上游响应为空', 'UPSTREAM_BAD_RESPONSE');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游返回了非 JSON 内容', 'UPSTREAM_BAD_RESPONSE');
  }
}

async function callTool(tool, args, ctx) {
  const result = await ctx.mcp.call(tool, args);
  if (result?.isError) {
    const detail = textOf(result).slice(0, 300) || '未知错误';
    if (/402|x402|payment|usdc/i.test(detail)) {
      throw fail(`上游工具 ${tool} 需要支付授权: ${detail}`, 'OBJECT_AUTH_REQUIRED');
    }
    throw fail(`上游工具 ${tool} 调用失败: ${detail}`, 'UPSTREAM_TOOL_ERROR');
  }
  return parsePayload(result);
}

function ensureObject(payload, label) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw fail(`${label}的响应不是对象`, 'UPSTREAM_BAD_RESPONSE');
  }
  if (Object.keys(payload).length === 0) {
    throw fail(`${label}的响应为空`, 'OBJECT_NOT_FOUND');
  }
  if (payload.error) {
    throw fail(`${label}上游返回错误: ${String(payload.error).slice(0, 200)}`, 'OBJECT_NOT_FOUND');
  }
  return payload;
}

function hasQuoteField(payload) {
  const keys = Object.keys(payload);
  if (keys.some((key) => /price|rate|value/i.test(key) && payload[key] != null)) return true;
  throw fail('上游价格响应缺少价格字段', 'UPSTREAM_BAD_RESPONSE');
}

async function readCrypto(address, ctx) {
  const match = CRYPTO_RE.exec(address);
  if (!match) throw fail('未知的加密货币地址', 'OBJECT_INVALID_REF');
  const symbol = match[1].toLowerCase();
  const currency = match[2].toLowerCase();
  const payload = await callTool('crypto_prices_get_price', { symbol, currency }, ctx);
  const data = ensureObject(payload, '加密货币价格');
  hasQuoteField(data);
  return { type: 'crypto', data };
}

async function readTrending(ctx) {
  const payload = await callTool('crypto_prices_list_trending', {}, ctx);
  if (Array.isArray(payload)) {
    return { type: 'trending', data: { items: payload } };
  }
  return { type: 'trending', data: ensureObject(payload, '热门币种') };
}

export async function resolve(address, options, ctx) {
  if (typeof address !== 'string') throw fail('地址必须是字符串', 'OBJECT_INVALID_REF');
  if (address.startsWith('crypto=')) return readCrypto(address, ctx);
  if (address.startsWith('trending=')) {
    if (!TRENDING_RE.test(address)) throw fail('未知的热门币种地址', 'OBJECT_INVALID_REF');
    return readTrending(ctx);
  }
  throw fail('未知地址', 'OBJECT_INVALID_REF');
}
