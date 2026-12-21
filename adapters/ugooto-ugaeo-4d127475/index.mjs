const ADAPTER_ID = 'ugooto-ugaeo-4d127475';
const SOURCE_LIST = 'ugaeo_list_platforms_src';
const SOURCE_AUTH = 'ugaeo_check_auth_src';
const PLATFORM_ID = /^[a-z0-9][a-z0-9-]*$/;

function objectError(message, code) {
  return Object.assign(new Error(message), { code });
}

function textOf(result) {
  const content = result && Array.isArray(result.content) ? result.content : [];
  const part = content.find((item) => item && item.type === 'text' && typeof item.text === 'string');
  return part ? part.text : '';
}

function decodePayload(result) {
  if (result && result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = textOf(result);
  if (!text) throw new Error('上游未返回可解析内容');
  return JSON.parse(text);
}

function upstreamMessage(result) {
  try {
    const payload = decodePayload(result);
    if (payload && typeof payload.error === 'string' && payload.error) return payload.error;
  } catch (_) {
    // 退回原始文本
  }
  return textOf(result) || '上游读取失败';
}

async function callSource(name, args, ctx) {
  const result = await ctx.mcp.call(name, args);
  if (result && result.isError) throw new Error(upstreamMessage(result));
  return decodePayload(result);
}

function platformsFromPayload(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && Array.isArray(payload.platforms)) return payload.platforms;
  throw new Error('上游平台列表格式无法识别');
}

function isAddressablePlatform(platform) {
  return Boolean(platform && typeof platform.id === 'string' && PLATFORM_ID.test(platform.id));
}

async function loadPlatforms(ctx) {
  const payload = await callSource(SOURCE_LIST, { forceRefresh: false }, ctx);
  return platformsFromPayload(payload).filter(isAddressablePlatform);
}

async function fetchAuth(id, ctx) {
  const payload = await callSource(SOURCE_AUTH, { platform: id }, ctx);
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('上游登录状态格式无法识别');
  }
  if (typeof payload.error === 'string' && payload.error.trim().toLowerCase() === 'platform not found') {
    throw objectError(`平台不存在: ${id}`, 'OBJECT_NOT_FOUND');
  }
  return payload;
}

function platformRef(id) {
  return `${ADAPTER_ID}@platform=${id}`;
}

function platformStatus(platform) {
  return platform.isAuthenticated ? '已登录' : '未登录';
}

function platformText(platform) {
  const name = typeof platform.name === 'string' && platform.name ? platform.name : platform.id;
  const user = typeof platform.username === 'string' && platform.username ? ` · ${platform.username}` : '';
  return `${name} (${platform.id}) · ${platformStatus(platform)}${user}`.replace(/\s+/g, ' ').trim();
}

function searchHaystack(platform) {
  const capabilities = Array.isArray(platform.capabilities) ? platform.capabilities.join(' ') : '';
  return [platform.id, platform.name, platform.username, platformStatus(platform), capabilities]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

async function resolvePlatform(id, ctx) {
  const catalog = await loadPlatforms(ctx);
  const meta = catalog.find((platform) => platform.id === id);
  if (!meta) throw objectError(`未找到平台: ${id}`, 'OBJECT_NOT_FOUND');
  const auth = await fetchAuth(id, ctx);
  return {
    type: 'platform',
    data: { ...meta, ...auth, id },
    links: {
      catalog: { ref: `${ADAPTER_ID}@platforms=all`, text: 'UGAEO 平台目录' }
    }
  };
}

async function resolveCatalog(ctx) {
  const catalog = await loadPlatforms(ctx);
  const items = catalog.map((platform) => ({
    ref: platformRef(platform.id),
    text: platformText(platform)
  }));
  return {
    type: 'collection',
    data: { items, total: items.length },
    links: {}
  };
}

export async function resolve(address, _options, ctx) {
  if (address === 'platforms=all') return resolveCatalog(ctx);
  const match = /^platform=([a-z0-9][a-z0-9-]*)$/.exec(address);
  if (!match) throw objectError(`未知地址: ${address}`, 'OBJECT_INVALID_REF');
  return resolvePlatform(match[1], ctx);
}

function normalizeLimit(value) {
  const limit = Number(value);
  if (!Number.isFinite(limit) || limit <= 0) return 10;
  return Math.min(Math.floor(limit), 50);
}

function errorMessage(error) {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/\s+/g, ' ').trim() || '搜索失败';
}

function matchesTokens(platform, tokens) {
  const haystack = searchHaystack(platform);
  return tokens.every((token) => haystack.includes(token));
}

async function search(query, options, ctx) {
  const startedAt = Date.now();
  try {
    const normalized = String(query ?? '').trim().toLowerCase();
    if (!normalized) throw new Error('查询词不能为空');
    const catalog = await loadPlatforms(ctx);
    const tokens = normalized.split(/\s+/).filter(Boolean);
    const limit = normalizeLimit(options && options.recallLimit);
    const matched = catalog.filter((platform) => matchesTokens(platform, tokens));
    const results = matched.slice(0, limit).map((platform) => ({
      ref: platformRef(platform.id),
      text: platformText(platform)
    }));
    return { ok: true, latencyMs: Date.now() - startedAt, results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: { kind: 'api', message: errorMessage(error) }
    };
  }
}

export const engine = {
  id: 'gateway.search:ugooto-ugaeo-4d127475',
  group: 'gateway.search',
  name: 'ugooto-ugaeo-4d127475',
  displayName: 'UGAEO 平台目录检索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['zhihu', '掘金', 'publish']
    }
  ],
  runtime: {
    kind: 'search',
    search
  }
};
