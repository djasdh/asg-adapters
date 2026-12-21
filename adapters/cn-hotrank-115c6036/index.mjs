const ADAPTER_ID = 'cn-hotrank-115c6036';
const REF_PREFIX = `${ADAPTER_ID}@trend=`;
const PLATFORM_LABELS = {
  toutiao: '今日头条',
  douyin: '抖音',
  weibo: '微博',
  baidu: '百度热搜',
};
const PLATFORMS = new Set(Object.keys(PLATFORM_LABELS));

function fail(message, code) {
  return Object.assign(new Error(message), code ? { code } : {});
}

function parseAddress(address) {
  const match = /^trend=([a-z]+)$/.exec(address);
  if (!match || !PLATFORMS.has(match[1])) {
    throw fail('未知热榜地址，平台仅支持 toutiao、douyin、weibo、baidu', 'OBJECT_INVALID_REF');
  }
  return match[1];
}

function parsePayload(result) {
  if (result?.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = result?.content?.find((part) => part?.type === 'text')?.text
    ?? result?.content?.[0]?.text;
  if (typeof text !== 'string' || text.length === 0) {
    throw fail('上游返回为空', 'OBJECT_UNAVAILABLE');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游返回内容无法解析为 JSON', 'OBJECT_UNAVAILABLE');
  }
}

function normalizeItem(item) {
  if (!item || typeof item !== 'object' || typeof item.title !== 'string' || typeof item.rank !== 'number') {
    throw fail('上游热榜条目格式异常', 'OBJECT_UNAVAILABLE');
  }
  const normalized = {
    rank: item.rank,
    title: item.title,
    heat: typeof item.heat === 'number' && Number.isFinite(item.heat) ? item.heat : null,
  };
  if (typeof item.tag === 'string' && item.tag.length > 0) normalized.tag = item.tag;
  if (typeof item.url === 'string' && item.url.length > 0) normalized.url = item.url;
  return normalized;
}

function buildLinks(current) {
  const links = {};
  for (const platform of PLATFORMS) {
    if (platform === current) continue;
    links[platform] = {
      ref: `${REF_PREFIX}${platform}`,
      text: `${PLATFORM_LABELS[platform]}热榜`,
    };
  }
  return links;
}

async function callHotRank(platform, signal, ctx) {
  let result;
  try {
    result = await ctx.mcp.call('get_hot_rank', { platform, count: 50 }, { signal });
  } catch (error) {
    throw fail(`上游调用失败：${error?.message ?? String(error)}`, 'OBJECT_UNAVAILABLE');
  }
  if (result?.isError) {
    const detail = result?.content?.[0]?.text;
    throw fail(`上游工具返回错误${detail ? `：${detail}` : ''}`, 'OBJECT_UNAVAILABLE');
  }
  return parsePayload(result);
}

export async function resolve(address, { signal }, ctx) {
  const platform = parseAddress(address);
  const payload = await callHotRank(platform, signal, ctx);
  if (!Array.isArray(payload?.results)) {
    throw fail('上游响应缺少 results 数组', 'OBJECT_UNAVAILABLE');
  }
  const result = payload.results.find((entry) => entry?.platform === platform);
  if (!result) {
    throw fail(`上游响应中没有 ${platform} 平台的数据`, 'OBJECT_NOT_FOUND');
  }
  if (result.ok !== true) {
    const reason = typeof result.error === 'string' && result.error ? `：${result.error}` : '';
    throw fail(`上游未能提供 ${platform} 热榜${reason}`, 'OBJECT_UNAVAILABLE');
  }
  if (!Array.isArray(result.items)) {
    throw fail('上游平台结果缺少 items 数组', 'OBJECT_UNAVAILABLE');
  }
  const data = {
    platform: result.platform,
    label: typeof result.label === 'string' ? result.label : PLATFORM_LABELS[platform],
    ok: true,
    stale: result.stale === true,
    fetchedAt: typeof result.fetchedAt === 'string' ? result.fetchedAt : null,
    generatedAt: typeof payload.generatedAt === 'string' ? payload.generatedAt : null,
    items: result.items.map(normalizeItem),
  };
  return { type: 'trend', data, links: buildLinks(platform) };
}
