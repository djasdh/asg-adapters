const TOOL = 'get_hot_list';

const SOURCE_TYPES = {
  trend: new Set(['zhihu', 'baidu', 'toutiao', 'bilibili', 'hackernews', 'github', 'v2ex']),
  news: new Set(['sspai', 'wallstreetcn']),
};

const ADDRESS_PATTERN = /^(trend|news)=([a-z]+)$/;

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function firstArray(value, keys) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return null;
  for (const key of keys) {
    if (Array.isArray(value[key])) return value[key];
  }
  return null;
}

function extractItems(payload, source) {
  const direct = firstArray(payload, ['result', 'items', 'list', source]);
  if (direct) return direct;
  const nested = payload?.data && typeof payload.data === 'object'
    ? firstArray(payload.data, ['items', 'result', 'list', source])
    : null;
  if (nested) return nested;
  throw new Error('上游响应中未找到热榜条目数组');
}

function extractPayload(result) {
  if (result.structuredContent != null) return result.structuredContent;
  const part = Array.isArray(result.content)
    ? result.content.find((entry) => entry.type === 'text')
    : null;
  if (!part?.text) throw new Error('上游未返回热榜内容');
  try {
    return JSON.parse(part.text);
  } catch {
    throw new Error('上游热榜内容不是可解析的 JSON');
  }
}

function toItem(entry, index) {
  if (!entry || typeof entry !== 'object') throw new Error('热榜条目格式无效');
  if (typeof entry.title !== 'string' || !entry.title.trim()) {
    throw new Error('热榜条目缺少标题');
  }
  return {
    rank: Number.isInteger(entry.rank) ? entry.rank : index + 1,
    title: entry.title,
    url: typeof entry.url === 'string' ? entry.url : null,
    score: entry.score ?? null,
  };
}

function upstreamError(result) {
  const part = Array.isArray(result.content)
    ? result.content.find((entry) => entry.type === 'text')
    : null;
  const detail = part?.text?.trim() || '上游工具返回错误';
  return new Error(`读取热榜失败：${detail}`);
}

export async function resolve(address, _options, ctx) {
  const match = ADDRESS_PATTERN.exec(address);
  if (!match || !SOURCE_TYPES[match[1]].has(match[2])) {
    throw invalidRef('未知的热榜地址');
  }
  const type = match[1];
  const source = match[2];
  const result = await ctx.mcp.call(TOOL, { sources: [source] });
  if (result?.isError) throw upstreamError(result);
  const payload = extractPayload(result);
  const items = extractItems(payload, source).map((entry, index) => toItem(entry, index));
  return { type, data: { source, items } };
}
