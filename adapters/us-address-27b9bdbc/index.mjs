const ADAPTER_ID = 'us-address-27b9bdbc';
const VALIDATE_SOURCE = 'us_address_validate';
const AUTOCOMPLETE_SOURCE = 'us_address_autocomplete';
const ENGINE_ID = 'gateway.search:us-address-27b9bdbc';

function invalidRef(message = '地址引用无效') {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function upstreamError(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_UPSTREAM_ERROR' });
}

function textOf(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  const block = blocks.find((item) => typeof item?.text === 'string');
  return block ? block.text : '';
}

function upstreamFailure(result) {
  const detail = textOf(result).replace(/\s+/g, ' ').trim().slice(0, 300);
  const authFailed = /UNAUTHORIZED|INVALID_TOKEN|KEY_REVOKED|FORBIDDEN_ORIGIN/i.test(detail);
  return Object.assign(new Error(detail || '上游读取失败'), {
    code: authFailed ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR',
  });
}

async function invoke(ctx, source, args, signal) {
  const result = signal
    ? await ctx.mcp.call(source, args, { signal })
    : await ctx.mcp.call(source, args);
  if (result?.isError) throw upstreamFailure(result);
  if (result?.structuredContent != null) return result.structuredContent;
  const text = textOf(result);
  if (!text) throw upstreamError('上游未返回内容');
  try {
    return JSON.parse(text);
  } catch {
    throw upstreamError('上游返回内容不是有效 JSON');
  }
}

function makeRef(type, text) {
  return `${ADAPTER_ID}@${type}=${encodeURIComponent(text)}`;
}

function parseRef(address, type) {
  if (typeof address !== 'string' || !address.startsWith(type + '=')) {
    throw invalidRef();
  }
  let text;
  try {
    text = decodeURIComponent(address.slice(type.length + 1)).trim();
  } catch {
    throw invalidRef('地址引用编码无效');
  }
  if (!text) throw invalidRef('地址引用内容为空');
  return text;
}

function oneLine(text) {
  return String(text).replace(/\s+/g, ' ').trim();
}

function suggestionsOf(payload) {
  const list = Array.isArray(payload)
    ? payload
    : payload?.suggestions ?? payload?.data?.suggestions;
  if (!Array.isArray(list)) throw upstreamError('上游补全响应缺少 suggestions');
  for (const item of list) {
    if (typeof item?.formatted !== 'string' || !item.formatted.trim()) {
      throw upstreamError('上游补全结果格式异常');
    }
  }
  return list;
}

function resultOf(payload) {
  const result = payload?.result ?? payload?.data?.result ?? payload;
  if (
    !result ||
    typeof result !== 'object' ||
    typeof result.formatted !== 'string' ||
    !result.components ||
    typeof result.components !== 'object' ||
    !['exact', 'partial', 'none'].includes(result.match)
  ) {
    throw upstreamError('上游校验结果格式异常');
  }
  return result;
}

async function autocomplete(ctx, query, limit, signal) {
  const payload = await invoke(
    ctx,
    AUTOCOMPLETE_SOURCE,
    { query, limit },
    signal,
  );
  return suggestionsOf(payload);
}

async function validateAddress(ctx, address, signal) {
  const payload = await invoke(ctx, VALIDATE_SOURCE, { address }, signal);
  return resultOf(payload);
}

function addressData(result) {
  const data = {
    formatted: result.formatted,
    components: result.components,
    match: result.match,
    lat: result.lat ?? null,
    lon: result.lon ?? null,
  };
  if (result.distance_m !== undefined) data.distance_m = result.distance_m;
  return data;
}

function referenceItems(suggestions) {
  return suggestions.map((suggestion) => {
    const text = oneLine(suggestion.formatted);
    return {
      ref: makeRef('address', text),
      text,
    };
  });
}

async function readAddress(address, opts, ctx) {
  const text = parseRef(address, 'address');
  const result = await validateAddress(ctx, text, opts?.signal);
  if (result.match === 'none') {
    throw Object.assign(new Error(`未找到匹配地址: ${text}`), {
      code: 'OBJECT_NOT_FOUND',
    });
  }
  return { type: 'address', data: addressData(result) };
}

async function readCollection(address, opts, ctx) {
  const query = parseRef(address, 'collection');
  const suggestions = await autocomplete(ctx, query, 10, opts?.signal);
  return {
    type: 'collection',
    data: { items: referenceItems(suggestions) },
  };
}

export async function resolve(address, opts, ctx) {
  if (typeof address !== 'string') throw invalidRef();
  if (address.startsWith('address=')) return readAddress(address, opts, ctx);
  if (address.startsWith('collection=')) return readCollection(address, opts, ctx);
  throw invalidRef();
}

export const engine = {
  id: ENGINE_ID,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: '美国地址候选搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        '393 west forest oa',
        '1600 Pennsylvania Ave NW Washington DC',
      ],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const text = oneLine(query ?? '');
        if (!text) throw new Error('查询内容不能为空');
        const recall = Number(options?.recallLimit);
        const limit = Number.isFinite(recall)
          ? Math.min(10, Math.max(1, Math.trunc(recall)))
          : 8;
        const suggestions = await autocomplete(
          ctx,
          text,
          limit,
          options?.signal,
        );
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: referenceItems(suggestions),
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: 'api',
            message: oneLine(error?.message ?? error).slice(0, 300) || '地址搜索失败',
          },
        };
      }
    },
  },
};
