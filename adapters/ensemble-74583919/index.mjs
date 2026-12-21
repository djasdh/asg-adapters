const ADAPTER_ID = 'ensemble-74583919';
const SYMBOL_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;
const MACRO_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,200}$/;
const ASSET_KEYS = ['assets', 'items', 'results', 'records', 'data'];
const SYMBOL_KEYS = ['symbol', 'ticker', 'code'];
const TYPE_KEYS = ['type', 'asset_type', 'assetType', 'security_type', 'instrument_type', 'kind', 'category', 'asset_class'];
const NAME_KEYS = ['name', 'title', 'long_name', 'short_name'];

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function firstString(object, keys) {
  for (const key of keys) {
    const value = object?.[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function symbolOf(record) {
  return firstString(record, SYMBOL_KEYS);
}

function nameOf(record) {
  return firstString(record, NAME_KEYS);
}

function objectType(record) {
  if (record?.is_etf === true) return 'etf';
  const raw = firstString(record, TYPE_KEYS).toLowerCase();
  if (/\betf\b|exchange[- ]traded/.test(raw)) return 'etf';
  if (/crypto|digital asset|digital currency/.test(raw)) return 'crypto';
  if (/\bstock\b|equity|common share/.test(raw)) return 'stock';
  return '';
}

function recordsOf(value, depth = 0) {
  if (depth > 3) return [];
  if (Array.isArray(value)) return value.filter(isObject);
  if (!isObject(value)) return [];
  for (const key of ASSET_KEYS) {
    if (!(key in value)) continue;
    const found = recordsOf(value[key], depth + 1);
    if (found.length) return found;
  }
  return [];
}

function resultMessage(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  const block = blocks.find((part) => part?.type === 'text' && typeof part.text === 'string');
  const raw = block?.text || result?.message || '上游调用失败';
  return String(raw).replace(/\s+/g, ' ').slice(0, 400);
}

function upstreamError(result) {
  const error = new Error(resultMessage(result));
  if (/auth|sign[- ]?in|unauthor|forbidden|401|403|oauth|login/i.test(error.message)) {
    error.code = 'OBJECT_AUTH_REQUIRED';
  }
  return error;
}

function decodeResult(result) {
  if (result?.structuredContent != null) return result.structuredContent;
  const text = result?.content?.find?.((part) => part?.type === 'text')?.text;
  if (typeof text !== 'string' || !text.trim()) {
    throw fail('上游返回为空', 'OBJECT_INVALID_RESPONSE');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游返回不是可解析的 JSON', 'OBJECT_INVALID_RESPONSE');
  }
}

async function callTool(ctx, name, args) {
  if (!ctx?.mcp?.call) throw fail('未提供 MCP 调用上下文', 'OBJECT_INVALID_RESPONSE');
  const result = await ctx.mcp.call(name, args);
  if (result?.isError) throw upstreamError(result);
  return decodeResult(result);
}

function candidateOf(record) {
  const symbol = symbolOf(record);
  const type = objectType(record);
  if (!type || !SYMBOL_RE.test(symbol)) return null;
  const ref = `${ADAPTER_ID}@${type}=${symbol}`;
  const label = [symbol, type.toUpperCase(), nameOf(record)].filter(Boolean).join(' · ');
  return { ref, text: label.replace(/\s+/g, ' ').trim() };
}

async function resolveAsset(type, rawSymbol, ctx) {
  if (!SYMBOL_RE.test(rawSymbol)) throw fail('无效的资产代码', 'OBJECT_INVALID_REF');
  const data = await callTool(ctx, 'list_assets', { query: rawSymbol, limit: 25 });
  const wanted = rawSymbol.toUpperCase();
  const matches = recordsOf(data).filter(
    (record) => symbolOf(record).toUpperCase() === wanted && objectType(record) === type,
  );
  if (matches.length !== 1) {
    const message = matches.length ? '匹配到多个资产，无法唯一定位' : '未找到指定资产';
    throw fail(message, 'OBJECT_NOT_FOUND');
  }
  return { type, data: matches[0] };
}

async function resolveMacro(id, ctx) {
  if (!MACRO_RE.test(id)) throw fail('无效的规范数据 ID', 'OBJECT_INVALID_REF');
  const data = await callTool(ctx, 'read_data', { ids: [id] });
  return { type: 'macro-data', data };
}

export async function resolve(address, { signal, version }, ctx) {
  const text = typeof address === 'string' ? address : '';
  const asset = /^(stock|etf|crypto)=([^=\s]+)$/.exec(text);
  if (asset) return resolveAsset(asset[1], asset[2], ctx);
  const macro = /^macro-data=([^=\s]+)$/.exec(text);
  if (macro) return resolveMacro(macro[1], ctx);
  throw fail('未知地址', 'OBJECT_INVALID_REF');
}

export const engine = {
  id: 'gateway.search:ensemble-74583919',
  group: 'gateway.search',
  name: 'ensemble-74583919',
  displayName: 'ENSEMBLE 资产候选',
  capabilities: () => [
    {
      category: 'finance',
      requiresQuery: true,
      examples: ['unlevered U.S. stock ETFs with low fees', '半导体 股票', 'bitcoin ETF'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options = {}, ctx) {
      const started = Date.now();
      try {
        const text = String(query ?? '').trim();
        if (!text) throw fail('搜索词不能为空', 'OBJECT_INVALID_REF');
        const requested = Number(options?.recallLimit);
        const limit = Number.isFinite(requested) && requested > 0
          ? Math.min(Math.floor(requested), 50)
          : 10;
        const data = await callTool(ctx, 'list_assets', { query: text, limit });
        const results = [];
        const seen = new Set();
        for (const record of recordsOf(data)) {
          const candidate = candidateOf(record);
          if (!candidate || seen.has(candidate.ref)) continue;
          seen.add(candidate.ref);
          results.push(candidate);
        }
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: String(error?.message || error) },
        };
      }
    },
  },
};
