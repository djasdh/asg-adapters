const ADAPTER_ID = 'hugging-face-blog-announcements-buy-4f686d21';
const FEED_URL = 'https://huggingface.co/blog/feed.xml';
const FEED_QUERY = 'What has the Hugging Face blog announced recently?';
const QUERY_TOOL = 'data_session_query';
const HIT_KEYS = ['hits', 'results', 'items', 'rows', 'documents', 'records'];
const AUTH_PATTERN = /(session|payment|paid|fund|escrow|wallet|usdc|register|unauthor|forbidden|402)/i;

function codedError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function responseText(result) {
  const content = Array.isArray(result.content) ? result.content : [];
  return content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function parsePayload(result) {
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = responseText(result).trim();
  if (!text) throw codedError('上游未返回可解析内容', 'OBJECT_READ_FAILED');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function findHits(value, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 2) return null;
  for (const key of HIT_KEYS) {
    if (Array.isArray(value[key])) return value[key];
  }
  return findHits(value.data, depth + 1);
}

async function queryUpstream(query, ctx) {
  const result = await ctx.mcp.call(QUERY_TOOL, { query });
  if (!result) throw codedError('上游未返回响应', 'OBJECT_READ_FAILED');
  if (result.isError) {
    const message = responseText(result).trim() || '上游读取失败';
    const code = AUTH_PATTERN.test(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_READ_FAILED';
    throw codedError(message, code);
  }
  const hits = findHits(parsePayload(result));
  if (!hits) throw codedError('上游响应中未找到命中列表', 'OBJECT_READ_FAILED');
  return hits;
}

function scalar(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function firstString(object, keys) {
  for (const key of keys) {
    const value = scalar(object[key]);
    if (value) return value;
  }
  return undefined;
}

function normalizePost(hit) {
  if (typeof hit === 'string') return { title: hit, text: hit };
  if (!hit || typeof hit !== 'object') return {};
  const fields = {
    title: firstString(hit, ['title', 'headline', 'name']),
    text: firstString(hit, ['text', 'summary', 'description', 'snippet', 'content']),
    url: firstString(hit, ['url', 'link', 'source_url', 'permalink']),
    publishedAt: firstString(hit, ['published_at', 'publishedAt', 'published', 'date']),
    author: firstString(hit, ['author', 'creator'])
  };
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
}

function parseFeedAddress(address) {
  const match = /^feed=(.+)$/.exec(address);
  if (!match) {
    throw codedError('未知地址，应为 feed=<经过 URL 编码的 feed 地址>', 'OBJECT_INVALID_REF');
  }
  let decoded;
  try {
    decoded = decodeURIComponent(match[1]);
  } catch {
    throw codedError('feed 地址编码无效', 'OBJECT_INVALID_REF');
  }
  if (decoded !== FEED_URL) {
    throw codedError('仅支持 Hugging Face 官方博客 feed', 'OBJECT_NOT_FOUND');
  }
  return decoded;
}

export async function resolve(address, options, ctx) {
  const feed = parseFeedAddress(address);
  const hits = await queryUpstream(FEED_QUERY, ctx);
  const posts = hits.map(normalizePost).filter((post) => Object.keys(post).length > 0);
  return {
    type: 'feed',
    data: {
      feed,
      query: FEED_QUERY,
      count: posts.length,
      posts
    }
  };
}
