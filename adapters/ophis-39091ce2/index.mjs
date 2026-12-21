const ADAPTER_ID = 'ophis-39091ce2';
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const ATOMS_RE = /^[1-9]\d*$/;
const SYMBOL_RE = /^[A-Za-z0-9._-]{1,20}$/;
const MAX_TOKENS_PER_CHAIN = 50;
const BPS_DEN = 10000n;

function adapterError(code, message) {
  return Object.assign(new Error(message), { code });
}

function invalid(message) {
  return adapterError('OBJECT_INVALID_REF', message);
}

function compact(obj) {
  const out = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) out[key] = value;
  }
  return out;
}

function queryOf(address, type) {
  const prefix = `${type}=`;
  if (typeof address !== 'string' || !address.startsWith(prefix)) {
    throw invalid(`地址必须形如 ${type}=...`);
  }
  return new URLSearchParams(address.slice(prefix.length));
}

function req(q, key) {
  const value = q.get(key);
  if (value === null || value.trim() === '') throw invalid(`缺少参数 ${key}`);
  return value.trim();
}

function optRaw(q, key) {
  return q.has(key) ? q.get(key) : undefined;
}

function opt(q, key) {
  const value = optRaw(q, key);
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

function parseUnsignedInt(raw, label) {
  if (!/^\d+$/.test(raw)) throw invalid(`${label} 必须是非负整数`);
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) throw invalid(`${label} 超出安全整数范围`);
  return value;
}

function parsePositiveInt(raw, label) {
  const value = parseUnsignedInt(raw, label);
  if (value < 1) throw invalid(`${label} 必须大于 0`);
  return value;
}

function intParam(q, key) {
  return parsePositiveInt(req(q, key), key);
}

function optInt(q, key, min, max = Number.MAX_SAFE_INTEGER) {
  const raw = opt(q, key);
  if (raw === undefined) return undefined;
  const value = parseUnsignedInt(raw, key);
  if (value < min || value > max) throw invalid(`${key} 超出允许范围`);
  return value;
}

function addressParam(q, key) {
  const value = req(q, key);
  if (!ADDRESS_RE.test(value)) throw invalid(`${key} 不是合法 EVM 地址`);
  return value;
}

function atomsParam(q, key) {
  const value = req(q, key);
  if (!ATOMS_RE.test(value)) throw invalid(`${key} 必须是正整数的原子单位十进制字符串`);
  return value;
}

function enumParam(q, key, allowed) {
  const value = req(q, key);
  if (!allowed.includes(value)) throw invalid(`${key} 只能是 ${allowed.join(' 或 ')}`);
  return value;
}

function optBool(q, key) {
  const value = opt(q, key);
  if (value === undefined) return undefined;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw invalid(`${key} 只能是 true 或 false`);
}

function contentText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((item) => item?.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n');
}

function parseEnvelope(result, label) {
  if (result?.structuredContent != null) return result.structuredContent;
  const text = contentText(result);
  if (text === '') throw adapterError('UPSTREAM_ERROR', `${label} 未返回文本内容`);
  try {
    return JSON.parse(text);
  } catch {
    throw adapterError('UPSTREAM_ERROR', `${label} 返回内容不是有效 JSON`);
  }
}

async function callUpstream(ctx, sourceName, args, label) {
  let result;
  try {
    result = await ctx.mcp.call(sourceName, args);
  } catch (e) {
    throw adapterError('UPSTREAM_UNAVAILABLE', `${label} 调用失败: ${e?.message ?? e}`);
  }
  if (result?.isError) {
    const text = contentText(result) || `${label} 上游返回错误`;
    const code = /no valid quote|not found|no liquidity/i.test(text)
      ? 'OBJECT_NOT_FOUND'
      : 'UPSTREAM_ERROR';
    throw adapterError(code, text);
  }
  return parseEnvelope(result, label);
}

function uniqueCanonical(result) {
  if (result?.found !== true || result?.ambiguous === true) return null;
  const address = result?.canonical?.address;
  return typeof address === 'string' && ADDRESS_RE.test(address) ? address : null;
}

async function resolveToken(ctx, chainId, token) {
  const trimmed = token.trim();
  if (ADDRESS_RE.test(trimmed)) return trimmed;
  if (!SYMBOL_RE.test(trimmed)) throw invalid(`代币标识无效: ${token}`);
  const result = await callUpstream(
    ctx,
    'ophis_resolve_token',
    { chainId, symbol: trimmed },
    'resolve_token',
  );
  const address = uniqueCanonical(result);
  if (address === null) {
    throw adapterError('OBJECT_NOT_FOUND', `链 ${chainId} 上没有唯一可信的代币 ${trimmed}`);
  }
  return address;
}

async function resolvePair(ctx, chainId, sell, buy) {
  const [sellToken, buyToken] = await Promise.all([
    resolveToken(ctx, chainId, sell),
    resolveToken(ctx, chainId, buy),
  ]);
  return { sellToken, buyToken };
}

function isAtoms(value) {
  return typeof value === 'string' && ATOMS_RE.test(value);
}

function quoteCore(quote) {
  if (!quote || typeof quote !== 'object') return null;
  return quote.quote && typeof quote.quote === 'object' ? quote.quote : quote;
}

function extractQuoteSide(quote) {
  const core = quoteCore(quote);
  if (!core || !isAtoms(core.sellAmount) || !isAtoms(core.buyAmount)) {
    throw adapterError('UPSTREAM_ERROR', 'get_quote 返回的报价缺少可用的 sellAmount/buyAmount');
  }
  return { sellAmount: core.sellAmount, buyAmount: core.buyAmount };
}

function scaleDown(atoms, bps) {
  const numerator = BigInt(atoms) * (BPS_DEN - BigInt(bps));
  return (numerator / BPS_DEN).toString();
}

function scaleUp(atoms, bps) {
  const numerator = BigInt(atoms) * (BPS_DEN + BigInt(bps));
  return ((numerator + BPS_DEN - 1n) / BPS_DEN).toString();
}

function ensurePositiveAtoms(value, label) {
  if (!ATOMS_RE.test(value)) throw adapterError('UPSTREAM_ERROR', `${label} 计算结果无效`);
  return value;
}

function tradeAmounts(quote, kind, amount, slippageBps) {
  const side = extractQuoteSide(quote);
  if (kind === 'sell') {
    const buyAmount = ensurePositiveAtoms(scaleDown(side.buyAmount, slippageBps), 'buyAmount');
    return { sellAmount: amount, buyAmount };
  }
  const sellAmount = ensurePositiveAtoms(scaleUp(side.sellAmount, slippageBps), 'sellAmount');
  return { buyAmount: amount, sellAmount };
}

function makeRef(type, params) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null) query.append(key, String(value));
  }
  return `${ADAPTER_ID}@${type}=${query.toString()}`;
}

async function resolvePrice(address, ctx) {
  const q = queryOf(address, 'price');
  const chainId = intParam(q, 'chain');
  const kind = enumParam(q, 'kind', ['sell', 'buy']);
  const amount = atomsParam(q, 'amount');
  const from = addressParam(q, 'from');
  const validForSeconds = optInt(q, 'validForSeconds', 1);
  const isStablePair = optBool(q, 'isStablePair');
  const { sellToken, buyToken } = await resolvePair(
    ctx,
    chainId,
    req(q, 'sell'),
    req(q, 'buy'),
  );
  const args = compact({
    chainId,
    sellToken,
    buyToken,
    kind,
    amount,
    from,
    validForSeconds,
    isStablePair,
  });
  const data = await callUpstream(ctx, 'ophis_get_quote', args, 'get_quote');
  const orderRef = makeRef('order', {
    chain: chainId,
    owner: from,
    sell: sellToken,
    buy: buyToken,
    kind,
    amount,
    slippageBps: 100,
  });
  return {
    type: 'price',
    data,
    links: {
      order: {
        ref: orderRef,
        text: '按该报价参数构建可签名订单（内部会重新校验实时报价）',
      },
    },
  };
}

async function resolveOrder(address, ctx) {
  const q = queryOf(address, 'order');
  const chainId = intParam(q, 'chain');
  const owner = addressParam(q, 'owner');
  const kind = enumParam(q, 'kind', ['sell', 'buy']);
  const amount = atomsParam(q, 'amount');
  const slippageBps = optInt(q, 'slippageBps', 0, 5000) ?? 100;
  const validForSeconds = optInt(q, 'validForSeconds', 60);
  const isStablePair = optBool(q, 'isStablePair');
  const partiallyFillable = optBool(q, 'partiallyFillable');
  const referrerCode = optRaw(q, 'referrerCode');
  const { sellToken, buyToken } = await resolvePair(
    ctx,
    chainId,
    req(q, 'sell'),
    req(q, 'buy'),
  );
  const quoteArgs = compact({
    chainId,
    sellToken,
    buyToken,
    kind,
    amount,
    from: owner,
    validForSeconds,
    isStablePair,
  });
  const quote = await callUpstream(ctx, 'ophis_get_quote', quoteArgs, 'get_quote');
  const amounts = tradeAmounts(quote, kind, amount, slippageBps);
  const buildArgs = compact({
    chainId,
    owner,
    sellToken,
    buyToken,
    sellAmount: amounts.sellAmount,
    buyAmount: amounts.buyAmount,
    kind,
    validForSeconds,
    isStablePair,
    partiallyFillable,
    slippageBips: slippageBps,
    referrerCode,
  });
  const data = await callUpstream(ctx, 'ophis_build_order', buildArgs, 'build_order');
  const priceRef = makeRef('price', {
    chain: chainId,
    sell: sellToken,
    buy: buyToken,
    kind,
    amount,
    from: owner,
  });
  return {
    type: 'order',
    data,
    links: {
      price: {
        ref: priceRef,
        text: '同一参数的实时报价',
      },
    },
  };
}

function parseChains(value) {
  if (value === undefined) return undefined;
  const parts = value.split(',').map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0) throw invalid('chains 不能为空');
  const ids = parts.map((part) => parsePositiveInt(part, 'chains'));
  return [...new Set(ids)];
}

function parseTokensValue(value) {
  const tokens = value.split(',').map((token) => token.trim()).filter(Boolean);
  if (tokens.length === 0 || tokens.length > MAX_TOKENS_PER_CHAIN) {
    throw invalid(`tokens 数量必须在 1 到 ${MAX_TOKENS_PER_CHAIN} 之间`);
  }
  for (const token of tokens) {
    if (!ADDRESS_RE.test(token)) throw invalid(`tokens 含非法地址: ${token}`);
  }
  return tokens;
}

function parseTokenSpec(spec, allowedChains) {
  const separator = spec.indexOf(':');
  if (separator <= 0) throw invalid('tokens 格式应为 <chainId>:<address>[,<address>...]');
  const chainId = parsePositiveInt(spec.slice(0, separator).trim(), 'tokens.chainId');
  const tokens = parseTokensValue(spec.slice(separator + 1));
  if (allowedChains !== undefined && !allowedChains.includes(chainId)) {
    throw invalid(`tokens 中的链 ${chainId} 不在 chains 内`);
  }
  return { chainId, tokens };
}

function parseTokensByChain(values, allowedChains) {
  if (values.length === 0) return undefined;
  const out = {};
  for (const spec of values) {
    const { chainId, tokens } = parseTokenSpec(spec, allowedChains);
    const key = String(chainId);
    const merged = (out[key] ?? []).concat(tokens);
    if (merged.length > MAX_TOKENS_PER_CHAIN) {
      throw invalid(`链 ${chainId} 的 tokens 总数量超过 ${MAX_TOKENS_PER_CHAIN}`);
    }
    out[key] = merged;
  }
  return out;
}

async function resolvePortfolio(address, ctx) {
  const q = queryOf(address, 'portfolio');
  const owner = addressParam(q, 'owner');
  const chainIds = parseChains(opt(q, 'chains'));
  const tokensByChain = parseTokensByChain(q.getAll('tokens'), chainIds);
  const args = compact({ owner, chainIds, tokensByChain });
  const data = await callUpstream(ctx, 'ophis_get_portfolio', args, 'get_portfolio');
  return { type: 'portfolio', data };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw invalid('对象地址必须是字符串');
  if (address.startsWith('price=')) return resolvePrice(address, ctx);
  if (address.startsWith('order=')) return resolveOrder(address, ctx);
  if (address.startsWith('portfolio=')) return resolvePortfolio(address, ctx);
  throw invalid('未知对象类型');
}
