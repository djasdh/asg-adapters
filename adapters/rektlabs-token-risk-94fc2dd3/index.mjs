const ADAPTER = 'rektlabs-token-risk-94fc2dd3';
const SEARCH_ID = 'gateway.search:rektlabs-token-risk-94fc2dd3';

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function textFromResult(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function parseJsonText(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw fail('上游返回的文本不是 JSON', 'OBJECT_UPSTREAM_ERROR');
  }
  if (data === null) throw fail('上游返回空 JSON', 'OBJECT_UPSTREAM_ERROR');
  return data;
}

function paymentHint(text) {
  return /x402|payment required|usdc|402/i.test(text);
}

function parsePayload(result) {
  if (result?.isError) {
    const raw = textFromResult(result) || JSON.stringify(result.structuredContent ?? '');
    const text = oneLine(raw).slice(0, 300) || '未知错误';
    const code = paymentHint(text) ? 'OBJECT_PAYMENT_REQUIRED' : 'OBJECT_UPSTREAM_ERROR';
    throw fail(`上游调用失败: ${text}`, code);
  }
  if (result?.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = textFromResult(result).trim();
  if (!text) throw fail('上游返回空内容', 'OBJECT_UPSTREAM_ERROR');
  return parseJsonText(text);
}

async function callTool(name, args, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(name, args);
  } catch (error) {
    if (error?.code === 'OBJECT_PAYMENT_REQUIRED' || error?.code === 'OBJECT_UPSTREAM_ERROR') {
      throw error;
    }
    const message = oneLine(error?.message || error).slice(0, 300);
    const code = paymentHint(message) ? 'OBJECT_PAYMENT_REQUIRED' : 'OBJECT_UPSTREAM_ERROR';
    throw fail(`上游调用 ${name} 失败: ${message}`, code);
  }
  return parsePayload(result);
}

function objectData(value) {
  if (Array.isArray(value)) return { items: value };
  if (value && typeof value === 'object') return value;
  return { value };
}

function parseScoreAddress(address) {
  const match = /^score=([a-z0-9][a-z0-9_-]*):([A-Za-z0-9]{20,})$/.exec(address);
  if (!match) throw fail('score 地址应形如 score=<chain>:<address>', 'OBJECT_INVALID_REF');
  return { chain: match[1], address: match[2] };
}

async function resolveScore(address, ctx) {
  const parsed = parseScoreAddress(address);
  const token = `${parsed.chain}:${parsed.address}`;
  const data = await callTool(
    'rekt_score',
    {
      token,
      address: parsed.address,
      chain: parsed.chain,
      query: token
    },
    ctx
  );
  return { type: 'score', data: objectData(data) };
}

async function resolveFeed(type, tool, ctx) {
  const data = await callTool(tool, {}, ctx);
  return { type, data: objectData(data) };
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function firstValue(...values) {
  for (const value of values) {
    if (value !== undefined && value !== null) return value;
  }
  return undefined;
}

function formatNumber(value) {
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number)) return '';
  return String(Number(number.toFixed(4)));
}

function baseOf(row) {
  if (row?.baseToken && typeof row.baseToken === 'object') return row.baseToken;
  if (row?.token && typeof row.token === 'object') return row.token;
  return {};
}

function tokenOf(row) {
  if (!row || typeof row !== 'object') return null;
  const base = baseOf(row);
  const chain = firstString(
    row.chainId,
    row.chain,
    row.network,
    row.chain_id,
    base.chainId
  ).toLowerCase();
  const address = firstString(
    base.address,
    row.tokenAddress,
    row.address,
    row.contract,
    row.contractAddress,
    row.token_address
  );
  if (!/^[a-z0-9][a-z0-9_-]*$/.test(chain)) return null;
  if (!/^[A-Za-z0-9]{20,}$/.test(address)) return null;
  return { chain, address, row, base };
}

function searchText(hit) {
  const row = hit.row;
  const base = hit.base;
  const symbol = firstString(base.symbol, row.symbol, row.ticker);
  const name = firstString(base.name, row.name, row.tokenName);
  const label = [name, symbol ? `(${symbol})` : ''].filter(Boolean).join(' ');
  const parts = [label || '代币', `chain=${hit.chain}`, `address=${hit.address}`];
  const price = formatNumber(firstValue(row.priceUsd, row.price, row.price_usd));
  if (price) parts.push(`priceUsd=${price}`);
  const liquidity = formatNumber(
    firstValue(row.liquidity?.usd, row.liquidityUsd, row.liquidity_usd)
  );
  if (liquidity) parts.push(`liquidityUsd=${liquidity}`);
  const fdv = formatNumber(firstValue(row.fdv, row.marketCap, row.marketCapUsd));
  if (fdv) parts.push(`fdv=${fdv}`);
  return oneLine(parts.join(' | '));
}

function listFromObject(node) {
  if (!node || typeof node !== 'object') return null;
  for (const key of ['pairs', 'results', 'tokens', 'items', 'profiles']) {
    if (Array.isArray(node[key])) return node[key];
  }
  return null;
}

function searchRows(data) {
  const candidates = [data, data?.data, data?.result, data?.response];
  for (const node of candidates) {
    if (Array.isArray(node)) return node;
  }
  for (const node of candidates) {
    const rows = listFromObject(node);
    if (rows) return rows;
  }
  return null;
}

function addResult(results, seen, hit) {
  const ref = `${ADAPTER}@score=${hit.chain}:${hit.address}`;
  if (seen.has(ref)) return;
  seen.add(ref);
  results.push({ ref, text: searchText(hit) });
}

function buildResults(rows, limit) {
  const results = [];
  const seen = new Set();
  for (const row of rows) {
    if (results.length >= limit) break;
    const hit = tokenOf(row);
    if (!hit) continue;
    addResult(results, seen, hit);
  }
  return results;
}

function searchLimit(options) {
  const raw = Number(options?.recallLimit);
  if (!Number.isFinite(raw) || raw <= 0) return 5;
  return Math.min(Math.trunc(raw), 20);
}

async function runSearch(query, options, ctx) {
  const q = oneLine(query);
  if (!q) {
    return {
      ok: false,
      latencyMs: 0,
      error: { kind: 'invalid_query', message: 'query 不能为空' }
    };
  }
  const started = Date.now();
  try {
    const limit = searchLimit(options);
    const data = await callTool('rekt_search', { query: q, q, limit }, ctx);
    const rows = searchRows(data);
    if (rows === null) {
      throw fail('上游搜索响应结构无法识别', 'OBJECT_UPSTREAM_ERROR');
    }
    return { ok: true, latencyMs: Date.now() - started, results: buildResults(rows, limit) };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: {
        kind: 'api',
        message: oneLine(error?.message || error).slice(0, 300) || '上游搜索失败'
      }
    };
  }
}

export const engine = {
  id: SEARCH_ID,
  group: 'gateway.search',
  name: 'rektlabs_token_search',
  displayName: 'REKTLABS 代币风险搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['PEPE', 'base USDC', 'solana WIF']
    }
  ],
  runtime: {
    kind: 'search',
    search: runSearch
  }
};

export async function resolve(address, context, ctx) {
  if (address.startsWith('score=')) return resolveScore(address, ctx);
  if (/^trending(?:=latest)?$/.test(address)) {
    return resolveFeed('trending', 'trending_boosted', ctx);
  }
  if (/^new_profiles(?:=latest)?$/.test(address)) {
    return resolveFeed('new_profiles', 'new_profiles', ctx);
  }
  throw fail('未知地址或对象类型', 'OBJECT_INVALID_REF');
}
