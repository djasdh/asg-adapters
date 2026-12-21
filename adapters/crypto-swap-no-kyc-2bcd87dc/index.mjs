const ADAPTER_ID = 'crypto-swap-no-kyc-2bcd87dc';
const SOURCE_FIND_COINS = 'crypto_find_coins';
const SOURCE_GET_QUOTE = 'crypto_get_quote';
const SEARCH_ENGINE_ID = `gateway.search:${ADAPTER_ID}`;

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function notFound(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_NOT_FOUND' });
}

function objectOrEmpty(value) {
  return value && typeof value === 'object' ? value : {};
}

function coinCode(value) {
  if (!value || typeof value !== 'object') return null;
  const code = value.code ?? value.coin?.code;
  return typeof code === 'string' && code.length > 0 ? code : null;
}

function coinBody(coin) {
  const base = objectOrEmpty(coin);
  if (base.coin && typeof base.coin === 'object') return base.coin;
  return base;
}

function coinText(coin) {
  const body = coinBody(coin);
  const parts = [];
  const code = coinCode(coin);
  if (code) parts.push(code);
  for (const key of ['name', 'network']) {
    const value = body[key];
    if (typeof value === 'string' && value.trim()) parts.push(value.trim());
  }
  return parts.join(' · ').replace(/\s+/g, ' ').trim();
}

function findCoinArray(root) {
  const queue = [root];
  let visited = 0;
  while (queue.length > 0) {
    if (visited >= 200) break;
    const value = queue.shift();
    visited += 1;
    if (Array.isArray(value)) {
      if (value.some((item) => coinCode(item))) return value;
    } else if (value && typeof value === 'object') {
      queue.push(...Object.values(value));
    }
  }
  return null;
}

function contentText(result) {
  if (!Array.isArray(result.content)) return '';
  const part = result.content.find((item) => item?.type === 'text' && typeof item.text === 'string');
  return part ? part.text.trim() : '';
}

function upstreamError(result) {
  const message = contentText(result) || '上游工具调用失败';
  const error = new Error(message);
  if (/unauthorized|forbidden|api key|credential|authentication/i.test(message)) {
    error.code = 'OBJECT_AUTH_REQUIRED';
  }
  return error;
}

function parseTextContent(result) {
  const item = Array.isArray(result.content)
    ? result.content.find((part) => part?.type === 'text' && typeof part.text === 'string')
    : undefined;
  if (!item) throw new Error('上游未返回可解析数据');
  try {
    return JSON.parse(item.text);
  } catch {
    throw new Error('上游文本响应不是 JSON');
  }
}

async function callTool(sourceId, args, ctx, signal) {
  const options = signal ? { signal } : undefined;
  const result = await ctx.mcp.call(sourceId, args, options);
  if (result.isError) throw upstreamError(result);
  if (result.structuredContent !== undefined) return result.structuredContent;
  return parseTextContent(result);
}

function decodeCoinCode(text) {
  let decoded;
  try {
    decoded = decodeURIComponent(text);
  } catch {
    throw invalidRef('币种代码编码无效');
  }
  if (!decoded || decoded.length > 128 || /[\s?#&=]/.test(decoded)) {
    throw invalidRef('币种代码格式无效');
  }
  return decoded;
}

function parseAmount(text) {
  if (!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(text)) throw invalidRef('amount 必须是非负十进制数');
  const amount = Number(text);
  if (!Number.isFinite(amount) || amount <= 0) throw invalidRef('amount 必须大于 0');
  return amount;
}

function parsePriceAddress(address) {
  const match = /^price=([^?=&\s]+)->([^?=&\s]+)\?amount=([^&#\s]+)$/.exec(address);
  if (!match) throw invalidRef('价格地址格式应为 price=<from>-><to>?amount=<amount>');
  return {
    type: 'price',
    from: decodeCoinCode(match[1]),
    to: decodeCoinCode(match[2]),
    amount: parseAmount(match[3]),
  };
}

function parseAddress(address) {
  if (typeof address !== 'string') throw invalidRef('地址必须是字符串');
  if (address.startsWith('crypto=')) {
    return { type: 'crypto', code: decodeCoinCode(address.slice(7)) };
  }
  if (address.startsWith('price=')) return parsePriceAddress(address);
  throw invalidRef('未知地址');
}

async function resolveCrypto(code, ctx, signal) {
  const payload = await callTool(SOURCE_FIND_COINS, { query: code }, ctx, signal);
  const coins = findCoinArray(payload);
  if (!coins) throw new Error('上游响应中没有币种列表');
  const coin = coins.find((item) => coinCode(item) === code);
  if (!coin) throw notFound(`未找到币种代码 ${code}`);
  return { type: 'crypto', data: coin };
}

async function resolvePrice(parsed, ctx, signal) {
  const payload = await callTool(
    SOURCE_GET_QUOTE,
    { from: parsed.from, to: parsed.to, amount: parsed.amount },
    ctx,
    signal,
  );
  if (!payload || typeof payload !== 'object') throw new Error('上游报价响应格式无效');
  return { type: 'price', data: payload };
}

export async function resolve(address, context, ctx) {
  const parsed = parseAddress(address);
  const signal = context?.signal;
  if (parsed.type === 'crypto') return resolveCrypto(parsed.code, ctx, signal);
  return resolvePrice(parsed, ctx, signal);
}

function normalizeQuery(query) {
  return typeof query === 'string' ? query.trim() : '';
}

function resultLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 20;
  const whole = Math.floor(number);
  if (whole < 1) return 20;
  return Math.min(whole, 50);
}

function toSearchResults(coins, recallLimit) {
  const limit = resultLimit(recallLimit);
  const results = [];
  for (const coin of coins) {
    const code = coinCode(coin);
    if (!code) continue;
    results.push({
      ref: `${ADAPTER_ID}@crypto=${encodeURIComponent(code)}`,
      text: coinText(coin),
    });
    if (results.length >= limit) break;
  }
  return results;
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function errorKind(error) {
  return error?.code === 'OBJECT_INVALID_REF' ? 'invalid' : 'api';
}

export const engine = {
  id: SEARCH_ENGINE_ID,
  group: 'gateway.search',
  name: 'crypto-swap-no-kyc-2bcd87dc',
  displayName: 'Crypto Swap No KYC',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['BTC', 'USDT Tron', 'USDC Base', 'ZEC'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const normalized = normalizeQuery(query);
        if (!normalized) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'invalid', message: '查询不能为空' },
          };
        }
        const payload = await callTool(SOURCE_FIND_COINS, { query: normalized }, ctx, options?.signal);
        const coins = findCoinArray(payload);
        if (!coins) throw new Error('上游响应中没有币种列表');
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: toSearchResults(coins, options?.recallLimit),
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: errorKind(error), message: errorMessage(error) },
        };
      }
    },
  },
};
