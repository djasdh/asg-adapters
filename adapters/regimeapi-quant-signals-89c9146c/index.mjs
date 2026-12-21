const ADAPTER_ID = 'regimeapi-quant-signals-89c9146c';
const CRYPTO_PAIRS = ['BTC-USD', 'ETH-USD'];
const SOURCE = {
  crypto: 'regimeapi_crypto_regime',
  macro: 'regimeapi_macro_signals',
};

function refError(code, message) {
  return Object.assign(new Error(message), { code });
}

function payloadFrom(result) {
  if (result?.isError) {
    const detail = Array.isArray(result.content)
      ? result.content.filter((part) => part?.type === 'text').map((part) => part.text).join(' ')
      : '';
    throw new Error(detail || '上游工具返回错误');
  }
  if (result?.structuredContent != null) return result.structuredContent;
  const text = Array.isArray(result?.content)
    ? result.content.filter((part) => part?.type === 'text').map((part) => part.text).join('')
    : '';
  if (!text) throw new Error('上游工具未返回可解析内容');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游工具返回内容不是合法 JSON');
  }
}

async function callTool(ctx, source, args) {
  const result = await ctx.mcp.call(source, args);
  return payloadFrom(result);
}

function compact(value, limit) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return String(text ?? '').replace(/\s+/g, ' ').slice(0, limit);
}

function buildCryptoCandidates(payload) {
  const assets = payload && typeof payload === 'object' ? payload.assets : undefined;
  if (!assets || typeof assets !== 'object') return [];
  return CRYPTO_PAIRS
    .filter((pair) => assets[pair] && typeof assets[pair] === 'object')
    .map((pair) => {
      const label = pair === 'BTC-USD' ? '比特币 bitcoin' : '以太坊 ethereum';
      return {
        ref: `${ADAPTER_ID}@crypto=${pair}`,
        text: `${pair} ${label} 加密资产趋势：${compact(assets[pair], 520)}`,
        terms: [pair, label, 'crypto 加密货币 加密资产'],
      };
    });
}

function buildMacroCandidate(payload) {
  return {
    ref: `${ADAPTER_ID}@macro-data=us`,
    text: `美国宏观数据 macro FRED：${compact(payload, 620)}`,
    terms: [
      'macro 宏观 美国 FRED',
      'vix 波动率',
      'yield 收益率 利率 利差',
      'credit 信用 hy oas',
      'fed 联邦基金',
    ],
  };
}

function matchesQuery(candidate, query) {
  const q = query.toLowerCase();
  const haystack = `${candidate.ref} ${candidate.text} ${candidate.terms.join(' ')}`.toLowerCase();
  if (haystack.includes(q)) return true;
  const tokens = q.split(/[\s,，;；、/|]+/).filter(Boolean);
  return tokens.some((token) => haystack.includes(token));
}

async function collectCandidates(ctx) {
  const [cryptoResult, macroResult] = await Promise.allSettled([
    callTool(ctx, SOURCE.crypto, {}),
    callTool(ctx, SOURCE.macro, {}),
  ]);
  const candidates = [];
  const errors = [];
  if (cryptoResult.status === 'fulfilled') candidates.push(...buildCryptoCandidates(cryptoResult.value));
  else errors.push(cryptoResult.reason);
  if (macroResult.status === 'fulfilled') candidates.push(buildMacroCandidate(macroResult.value));
  else errors.push(macroResult.reason);
  if (!candidates.length && errors.length) throw errors[0];
  return candidates;
}

function limitResults(results, recallLimit) {
  return Number.isInteger(recallLimit) && recallLimit > 0 ? results.slice(0, recallLimit) : results;
}

export async function resolve(address, options, ctx) {
  if (typeof address !== 'string') throw refError('OBJECT_INVALID_REF', '对象地址必须是字符串');
  const cryptoMatch = /^crypto=([A-Za-z0-9-]+)$/.exec(address);
  if (cryptoMatch) {
    const pair = cryptoMatch[1].toUpperCase();
    if (!CRYPTO_PAIRS.includes(pair)) throw refError('OBJECT_NOT_FOUND', `未知加密货币交易对: ${pair}`);
    const data = await callTool(ctx, SOURCE.crypto, { pair });
    return { type: 'crypto', data };
  }
  if (/^macro-data=us$/i.test(address)) {
    const data = await callTool(ctx, SOURCE.macro, {});
    return { type: 'macro-data', data };
  }
  throw refError('OBJECT_INVALID_REF', `无法解析对象地址: ${address}`);
}

export const engine = {
  id: 'gateway.search:regimeapi-quant-signals-89c9146c',
  group: 'gateway.search',
  name: 'regimeapi-quant-signals-89c9146c',
  displayName: 'RegimeAPI 宏观与加密体制',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['BTC-USD 趋势', 'ETH 波动率', '美国宏观 VIX 信用利差'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      const q = String(query ?? '').trim();
      if (!q) return { ok: true, latencyMs: Date.now() - startedAt, results: [] };
      try {
        const candidates = await collectCandidates(ctx);
        const results = candidates
          .filter((candidate) => matchesQuery(candidate, q))
          .map(({ ref, text }) => ({ ref, text }));
        return {
          ok: true,
          latencyMs: Date.now() - startedAt,
          results: limitResults(results, options?.recallLimit),
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: { kind: 'api', message: String(error?.message ?? error) },
        };
      }
    },
  },
};
