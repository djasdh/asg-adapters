const ADAPTER_ID = 'cryptomarkets-exchange-listings-and-a18c064a';
const TOOL = 'crypto_listings';
const ASSET_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,19}$/;
const MAX_TEXT = 1000;

function codedError(message, code) {
  return Object.assign(new Error(message), { code });
}

function parseAsset(value) {
  let raw = String(value ?? '').trim();
  if (raw.startsWith('$')) raw = raw.slice(1);
  if (!ASSET_RE.test(raw)) return null;
  return raw.toUpperCase();
}

function resultText(result) {
  return (result?.content ?? [])
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function payloadOf(result) {
  if (result?.structuredContent != null) return result.structuredContent;
  const text = resultText(result).trim();
  if (!text) throw codedError('CryptoMarkets 返回了空响应', 'UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    throw codedError('CryptoMarkets 返回了非 JSON 响应', 'UPSTREAM_ERROR');
  }
}

function extractItems(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  if (Array.isArray(payload.items)) return payload.items;
  const arrays = Object.values(payload).filter(Array.isArray);
  return arrays.length === 1 ? arrays[0] : [];
}

function upstreamFailure(result) {
  const text = resultText(result).replace(/\s+/g, ' ').trim();
  const authProblem = /unauthor|forbidden|api[ _-]?key|401|403/i.test(text);
  const code = authProblem ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR';
  const detail = text ? `：${text.slice(0, 300)}` : '';
  throw codedError(`CryptoMarkets 上游读取失败${detail}`, code);
}

async function fetchListings(asset, signal, ctx) {
  const result = await ctx.mcp.call(TOOL, { asset }, { signal });
  if (result?.isError) upstreamFailure(result);
  return extractItems(payloadOf(result));
}

function compact(text) {
  return String(text).replace(/\s+/g, ' ').trim();
}

function itemLine(item) {
  if (typeof item === 'string') return item;
  if (!item || typeof item !== 'object') return String(item ?? '');
  const parts = [];
  for (const [key, value] of Object.entries(item)) {
    if (value == null) continue;
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      const text = String(value).trim();
      if (text) parts.push(`${key}: ${text}`);
    }
  }
  return parts.join('；') || JSON.stringify(item);
}

function searchText(asset, items) {
  const sample = items.slice(0, 3).map((item) => compact(itemLine(item))).join(' | ');
  const more = items.length > 3 ? ` | 另有 ${items.length - 3} 条` : '';
  return compact(`${asset} 近30天共 ${items.length} 条交易所公告：${sample}${more}`).slice(0, MAX_TEXT);
}

export async function resolve(address, { signal }, ctx) {
  const match = /^crypto=([^&#\s]+)$/.exec(String(address ?? ''));
  const asset = match ? parseAsset(match[1]) : null;
  if (!asset) {
    throw codedError('地址应为 crypto=<资产符号>，例如 crypto=BTC', 'OBJECT_INVALID_REF');
  }
  const listings = await fetchListings(asset, signal, ctx);
  if (!listings.length) {
    throw codedError(`未找到资产 ${asset} 近30天的交易所公告`, 'OBJECT_NOT_FOUND');
  }
  return { type: 'crypto', data: { asset, windowDays: 30, listings } };
}

export const engine = {
  id: 'gateway.search:cryptomarkets-exchange-listings-and-a18c064a',
  group: 'gateway.search',
  name: 'cryptomarkets-exchange-listings-and-a18c064a',
  displayName: 'CryptoMarkets 币种公告',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['BTC', 'ETH', 'SOL']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const asset = parseAsset(query);
        if (!asset) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'api', message: '查询需为资产符号，例如 BTC 或 ETH' }
          };
        }
        const items = await fetchListings(asset, options?.signal, ctx);
        const results = items.length
          ? [{ ref: `${ADAPTER_ID}@crypto=${asset}`, text: searchText(asset, items) }]
          : [];
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        const message = compact(error?.message || String(error)).slice(0, 300);
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: message || '搜索失败' }
        };
      }
    }
  }
};
