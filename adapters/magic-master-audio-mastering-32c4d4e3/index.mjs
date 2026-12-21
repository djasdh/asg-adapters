const ADAPTER_ID = 'magic-master-audio-mastering-32c4d4e3';

const REF = Object.freeze({
  presets: `${ADAPTER_ID}@presets=all`,
  pricing: `${ADAPTER_ID}@pricing=current`,
  serviceInfo: `${ADAPTER_ID}@service-info=current`,
  limits: `${ADAPTER_ID}@limits=current`,
});

const TOOL = Object.freeze({
  presets: 'list_presets',
  pricing: 'get_pricing',
  serviceInfo: 'get_service_info',
  limits: 'check_limits',
});

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function objectError(code, message) {
  return Object.assign(new Error(message), { code });
}

function textContent(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter((item) => item && item.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n')
    .trim();
}

function upstreamError(result) {
  const message = oneLine(textContent(result) || '上游工具返回错误');
  if (/401|403|unauthor|oauth|api[-_ ]?key|forbidden/i.test(message)) {
    return objectError('OBJECT_AUTH_REQUIRED', message);
  }
  if (/not found|404|unknown/i.test(message)) {
    return objectError('OBJECT_NOT_FOUND', message);
  }
  return objectError('OBJECT_UPSTREAM_ERROR', message);
}

function payloadOf(result) {
  if (!result) throw new Error('上游无响应');
  if (result.isError) throw upstreamError(result);
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = textContent(result);
  if (!text) throw new Error('上游返回空内容');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function extractPresets(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return null;
  for (const key of ['presets', 'items', 'data', 'result']) {
    const value = payload[key];
    if (Array.isArray(value)) return value;
    if (value && typeof value === 'object') {
      const nested = extractPresets(value);
      if (nested) return nested;
    }
  }
  return null;
}

async function fetchPresets(ctx) {
  const result = await ctx.mcp.call(TOOL.presets, {});
  const payload = payloadOf(result);
  const presets = extractPresets(payload);
  if (!presets) throw new Error('list_presets 响应中未找到预设数组');
  return presets;
}

function firstField(record, names) {
  if (!record || typeof record !== 'object') return undefined;
  for (const name of names) {
    const value = record[name];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function presetKey(record) {
  const value = firstField(record, ['key', 'preset', 'id', 'slug', 'name']);
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const key = oneLine(value);
  return key || null;
}

function describePreset(record, key) {
  const name = firstField(record, ['name', 'title']) ?? key;
  const lufs = firstField(record, ['target_lufs', 'lufs', 'target', 'loudness']);
  const parts = [`key=${key}`, `name=${oneLine(name)}`];
  if (lufs !== undefined) parts.push(`target_lufs=${oneLine(lufs)}`);
  return oneLine(parts.join(' | '));
}

function toCandidate(record) {
  const key = presetKey(record);
  if (!key) return null;
  return {
    ref: `${ADAPTER_ID}@preset=${encodeURIComponent(key)}`,
    text: describePreset(record, key),
  };
}

function decodeKey(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw objectError('OBJECT_INVALID_REF', '预设地址编码无效');
  }
}

async function resolvePreset(key, ctx) {
  if (!key) throw objectError('OBJECT_INVALID_REF', '预设键为空');
  const presets = await fetchPresets(ctx);
  const wanted = key.toLowerCase();
  const record = presets.find((item) => {
    const candidate = presetKey(item);
    return candidate !== null && candidate.toLowerCase() === wanted;
  });
  if (!record) throw objectError('OBJECT_NOT_FOUND', `未找到预设 ${key}`);
  return {
    type: 'preset',
    data: record,
    links: {
      catalog: { ref: REF.presets, text: '全部母带预设' },
    },
  };
}

async function resolvePresets(ctx) {
  const presets = await fetchPresets(ctx);
  const items = presets.map(toCandidate).filter(Boolean);
  if (!items.length) throw new Error('上游未返回可定位的预设');
  return { type: 'presets', data: { items } };
}

async function resolveSingleton(type, tool, ctx) {
  const result = await ctx.mcp.call(tool, {});
  const payload = payloadOf(result);
  if (payload === null || payload === undefined) throw new Error(`${tool} 返回空内容`);
  const data = typeof payload === 'object' && !Array.isArray(payload) ? payload : { value: payload };
  return { type, data };
}

export async function resolve(address, { signal, version }, ctx) {
  const target = String(address ?? '');
  if (target === 'presets=all') return resolvePresets(ctx);
  if (target.startsWith('preset=')) return resolvePreset(decodeKey(target.slice(7)).trim(), ctx);
  if (target === 'pricing=current') return resolveSingleton('pricing', TOOL.pricing, ctx);
  if (target === 'service-info=current') return resolveSingleton('service-info', TOOL.serviceInfo, ctx);
  if (target === 'limits=current') return resolveSingleton('limits', TOOL.limits, ctx);
  throw objectError('OBJECT_INVALID_REF', '未知地址');
}

function queryTokens(query) {
  return String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
}

function matchesTokens(record, tokens) {
  const haystack = JSON.stringify(record).toLowerCase();
  return tokens.every((token) => haystack.includes(token));
}

function recallLimit(options) {
  const requested = Number(options && options.recallLimit);
  if (!Number.isFinite(requested) || requested <= 0) return 10;
  return Math.min(Math.floor(requested), 50);
}

async function searchPresets(query, options, ctx) {
  const started = Date.now();
  try {
    const tokens = queryTokens(query);
    if (!tokens.length) {
      return { ok: true, latencyMs: Date.now() - started, results: [] };
    }
    const presets = await fetchPresets(ctx);
    const results = presets
      .filter((item) => matchesTokens(item, tokens))
      .map(toCandidate)
      .filter(Boolean)
      .slice(0, recallLimit(options));
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: {
        kind: 'api',
        message: oneLine(error && error.message ? error.message : error),
      },
    };
  }
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'Magic Master 母带预设',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['podcast', 'edm', '-14 LUFS'],
    },
  ],
  runtime: {
    kind: 'search',
    search: searchPresets,
  },
};
