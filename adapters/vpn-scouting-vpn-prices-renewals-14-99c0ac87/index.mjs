const ADAPTER_ID = 'vpn-scouting-vpn-prices-renewals-14-99c0ac87';
const PROVIDERS_REF = `${ADAPTER_ID}@providers`;
const PRICE_INDEX_REF = `${ADAPTER_ID}@price_index`;
const SLUG_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw fail('操作已取消', 'ABORTED');
}

function textContent(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  return parts
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function decodeResult(result) {
  if (!result || typeof result !== 'object') {
    throw fail('上游未返回结果');
  }
  if (result.isError) {
    const message = textContent(result) || '上游工具调用失败';
    const code = /auth|unauthor|forbidden|api.?key|token/i.test(message)
      ? 'OBJECT_AUTH_REQUIRED'
      : undefined;
    throw fail(message, code);
  }
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = textContent(result);
  if (!text) throw fail('上游未返回可解析数据');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游返回的文本不是有效 JSON');
  }
}

async function callTool(ctx, tool, args, signal) {
  throwIfAborted(signal);
  const result = await ctx.mcp.call(tool, args);
  throwIfAborted(signal);
  return decodeResult(result);
}

function providerRows(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === 'object') {
    for (const key of ['providers', 'items']) {
      if (Array.isArray(payload[key])) return payload[key];
    }
  }
  throw fail('无法从上游结果定位服务商列表');
}

function validateProviderRow(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) {
    throw fail('上游服务商记录格式无效');
  }
  if (typeof row.slug !== 'string' || !SLUG_PATTERN.test(row.slug)) {
    throw fail('上游服务商记录缺少可用的 slug');
  }
  return row;
}

function oneLine(value) {
  return JSON.stringify(value).replace(/\s+/g, ' ').trim();
}

function itemText(row, maxLength) {
  const name =
    typeof row.name === 'string' && row.name.trim()
      ? row.name.replace(/\s+/g, ' ').trim()
      : row.slug;
  const body = oneLine(row);
  const compact = body.length > maxLength ? `${body.slice(0, maxLength)}…` : body;
  return `${name} — ${compact}`;
}

function providerRef(slug) {
  return `${ADAPTER_ID}@provider=${slug}`;
}

function queryTokens(query) {
  return String(query ?? '')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

async function resolveProvider(slug, ctx, signal) {
  const data = await callTool(ctx, 'get_provider', { slug }, signal);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw fail('上游服务商详情格式无效');
  }
  return {
    type: 'provider',
    data,
    links: {
      providers: {
        ref: PROVIDERS_REF,
        text: '全部 VPN 服务商',
      },
    },
  };
}

async function resolveProviders(ctx, signal) {
  const payload = await callTool(ctx, 'list_providers', {}, signal);
  const rows = providerRows(payload).map(validateProviderRow);
  return {
    type: 'collection',
    data: {
      items: rows.map((row) => ({
        ref: providerRef(row.slug),
        text: itemText(row, 300),
      })),
    },
  };
}

async function resolvePriceIndex(ctx, signal) {
  const data = await callTool(ctx, 'vpn_price_index', {}, signal);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw fail('上游价格指数格式无效');
  }
  return { type: 'price_index', data };
}

export async function resolve(address, { signal } = {}, ctx) {
  if (typeof address !== 'string') {
    throw fail('未知地址', 'OBJECT_INVALID_REF');
  }
  if (address === 'providers') return resolveProviders(ctx, signal);
  if (address === 'price_index') return resolvePriceIndex(ctx, signal);

  const match = /^provider=([a-z0-9][a-z0-9._-]*)$/.exec(address);
  if (!match) throw fail('未知地址', 'OBJECT_INVALID_REF');
  return resolveProvider(match[1], ctx, signal);
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: 'vpn_scouting_providers',
  displayName: 'VPN Scouting 服务商',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['NordVPN', 'Proton VPN', 'Surfshark'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options = {}, ctx) {
      const started = Date.now();
      try {
        throwIfAborted(options.signal);
        const tokens = queryTokens(query);
        if (!tokens.length) {
          return { ok: true, latencyMs: Date.now() - started, results: [] };
        }

        const payload = await callTool(ctx, 'list_providers', {}, options.signal);
        const rows = providerRows(payload).map(validateProviderRow);
        const requested = Number.isInteger(options.recallLimit)
          ? options.recallLimit
          : 10;
        const limit = Math.min(Math.max(requested, 1), 50);
        const results = [];

        for (const row of rows) {
          const haystack = JSON.stringify(row).toLowerCase();
          if (!tokens.every((token) => haystack.includes(token))) continue;
          results.push({
            ref: providerRef(row.slug),
            text: itemText(row, 1000),
          });
          if (results.length >= limit) break;
        }

        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: 'api',
            message: error?.message || '搜索失败',
          },
        };
      }
    },
  },
};
