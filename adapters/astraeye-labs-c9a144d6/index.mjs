const ADAPTER_ID = 'astraeye-labs-c9a144d6';
const SOURCE = 'astraeye_find_assets';

function fail(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function responseText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((item) => item?.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join(' ');
}

function isAuthFailure(text) {
  return /(oauth|unauthori[sz]ed|authentication|sign[\s-]?in|401)/i.test(text);
}

async function findAssets(query, ctx) {
  const result = await ctx.mcp.call(SOURCE, { query });
  if (result?.isError) {
    const details = responseText(result);
    const code = isAuthFailure(details) ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR';
    const message = details
      ? `AstraEye 上游读取失败：${details.slice(0, 300)}`
      : 'AstraEye 上游读取失败';
    throw fail(message, code);
  }
  if (result?.structuredContent != null) return result.structuredContent;
  const text = responseText(result);
  if (!text) throw fail('AstraEye 上游未返回可解析数据', 'UPSTREAM_INVALID_RESPONSE');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('AstraEye 上游返回了非 JSON 数据', 'UPSTREAM_INVALID_RESPONSE');
  }
}

function unwrapContainer(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return payload;
  for (const key of ['data', 'result']) {
    const value = payload[key];
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  }
  return payload;
}

function listFrom(payload) {
  const value = unwrapContainer(payload);
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return [];
  for (const key of ['assets', 'results', 'items', 'matches']) {
    if (Array.isArray(value[key])) return value[key];
  }
  return [];
}

function assetKind(asset) {
  const raw = String(
    asset?.asset_type ?? asset?.assetType ?? asset?.asset_class ?? asset?.type ?? asset?.kind ?? '',
  ).toLowerCase();
  if (/crypto|coin|token|digital.asset/.test(raw)) return 'crypto';
  if (/stock|equity|etf|fund|share/.test(raw)) return 'stock';
  return '';
}

function symbolOf(asset) {
  return String(asset?.symbol ?? asset?.ticker ?? asset?.code ?? '').trim().toUpperCase();
}

function isSafeSymbol(symbol) {
  return /^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(symbol);
}

function findMatchingAsset(payload, symbol, kind) {
  return listFrom(payload).find((asset) => {
    if (!asset || typeof asset !== 'object' || Array.isArray(asset)) return false;
    if (symbolOf(asset) !== symbol) return false;
    const actual = assetKind(asset);
    return actual === '' || actual === kind;
  });
}

function describeAsset(asset, kind, symbol) {
  const name = String(
    asset?.name ?? asset?.title ?? asset?.long_name ?? asset?.longName ?? '',
  )
    .replace(/\s+/g, ' ')
    .trim();
  const label = kind === 'crypto' ? '加密货币' : '股票/ETF';
  return name ? `${symbol} · ${name}（${label}）` : `${symbol}（${label}）`;
}

function toResult(asset) {
  if (!asset || typeof asset !== 'object' || Array.isArray(asset)) return null;
  const kind = assetKind(asset);
  const symbol = symbolOf(asset);
  if (!kind || !isSafeSymbol(symbol)) return null;
  return {
    ref: `${ADAPTER_ID}@${kind}=${symbol}`,
    text: describeAsset(asset, kind, symbol),
  };
}

export async function resolve(address, _options, ctx) {
  const match = /^(stock|crypto)=([A-Za-z0-9][A-Za-z0-9.-]{0,19})$/.exec(String(address));
  if (!match) {
    throw fail('地址应为 stock=<代码> 或 crypto=<代码>', 'OBJECT_INVALID_REF');
  }
  const kind = match[1];
  const symbol = match[2].toUpperCase();
  const payload = await findAssets(symbol, ctx);
  const asset = findMatchingAsset(payload, symbol, kind);
  if (!asset) {
    throw fail(`未找到 ${kind} 资产 ${symbol}`, 'OBJECT_NOT_FOUND');
  }
  return { type: kind, data: asset };
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'AstraEye 资产检索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['NVDA', 'BTC'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const text = String(query ?? '').trim();
      if (!text) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'invalid_argument', message: '查询不能为空' },
        };
      }
      try {
        const payload = await findAssets(text, ctx);
        const requested = Number(options?.recallLimit);
        const limit = Number.isFinite(requested) && requested > 0
          ? Math.min(Math.floor(requested), 20)
          : 10;
        const results = listFrom(payload).map(toResult).filter(Boolean).slice(0, limit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: error?.code === 'OBJECT_AUTH_REQUIRED' ? 'auth' : 'api',
            message: error?.message || 'AstraEye 查询失败',
          },
        };
      }
    },
  },
};
