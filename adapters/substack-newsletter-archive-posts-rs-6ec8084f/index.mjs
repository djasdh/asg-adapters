const ADAPTER_ID = 'substack-newsletter-archive-posts-rs-6ec8084f';
const FETCH_POSTS = 'substack_intel_6ec8084f_fetch_posts';
const SEARCH_ARCHIVE = 'substack_intel_6ec8084f_search_archive';
const PUBLICATION_STATS = 'substack_intel_6ec8084f_publication_stats';
const POST_FIELDS = ['postId', 'url', 'slug'];
const postLimit = 50;

export async function resolve(address, options = {}, ctx) {
  const parsed = parseAddress(address);
  const signal = options?.signal;
  switch (parsed.kind) {
    case 'newsletter':
      return resolveNewsletter(parsed.publication, signal, ctx);
    case 'post':
      return resolvePost(parsed.publication, parsed.postKey, signal, ctx);
    case 'metric':
      return resolveMetric(parsed.publication, signal, ctx);
    case 'rss-feed':
      return resolveRssFeed(parsed.publication, signal, ctx);
    default:
      throw invalidRef('未知对象类型');
  }
}

function failure(message, code) {
  return Object.assign(new Error(message), { code });
}

function invalidRef(message) {
  return failure(message, 'OBJECT_INVALID_REF');
}

function invalidPayload(message) {
  return failure(message, 'OBJECT_UPSTREAM_INVALID');
}

function decodePart(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw invalidRef('地址中的编码无效');
  }
}

function parseAddress(address) {
  const prefix = `${ADAPTER_ID}@`;
  if (typeof address !== 'string' || !address.startsWith(prefix)) {
    throw invalidRef('地址前缀不匹配');
  }
  const body = address.slice(prefix.length);
  const split = body.indexOf('=');
  if (split < 1 || split === body.length - 1) {
    throw invalidRef('地址格式无效');
  }
  const kind = body.slice(0, split);
  const raw = body.slice(split + 1);
  if (kind === 'post') return parsePostPart(raw);
  if (kind === 'newsletter' || kind === 'metric' || kind === 'rss-feed') {
    return { kind, publication: decodePart(raw) };
  }
  throw invalidRef('未知对象类型');
}

function parsePostPart(raw) {
  const slash = raw.indexOf('/');
  if (slash < 1 || slash === raw.length - 1) {
    throw invalidRef('文章地址格式无效');
  }
  return {
    kind: 'post',
    publication: decodePart(raw.slice(0, slash)),
    postKey: decodePart(raw.slice(slash + 1))
  };
}

function upstreamFailure(message) {
  const text = String(message ?? '上游调用失败').trim() || '上游调用失败';
  if (/unauthori[sz]ed|forbidden|401|403|bearer|api token/i.test(text)) {
    return failure(`上游需要有效的 Apify 授权：${text}`, 'OBJECT_AUTH_REQUIRED');
  }
  return failure(`上游调用失败：${text}`, 'OBJECT_UPSTREAM_ERROR');
}

function resultText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const part = content.find(item => item?.type === 'text' && typeof item.text === 'string');
  return part?.text ?? '上游工具返回错误';
}

function payloadOf(result) {
  if (result?.structuredContent !== undefined) return result.structuredContent;
  const content = Array.isArray(result?.content) ? result.content : [];
  const part = content.find(item => item?.type === 'text' && typeof item.text === 'string');
  if (!part) throw invalidPayload('上游响应缺少可解析内容');
  try {
    return JSON.parse(part.text);
  } catch {
    throw invalidPayload('上游文本响应不是 JSON');
  }
}

async function callTool(ctx, source, args, signal) {
  let result;
  try {
    result = await ctx.mcp.call(source, args, { signal });
  } catch (error) {
    throw upstreamFailure(error?.message ?? error);
  }
  if (result?.isError) throw upstreamFailure(resultText(result));
  return payloadOf(result);
}

function identifierOf(post) {
  for (const field of POST_FIELDS) {
    const value = post?.[field];
    if ((typeof value === 'string' && value.trim()) || typeof value === 'number') {
      return String(value);
    }
  }
  return null;
}

function validatePost(post) {
  if (!post || typeof post !== 'object' || Array.isArray(post) || !identifierOf(post)) {
    throw invalidPayload('上游文章记录无效或缺少 postId/url/slug');
  }
  return post;
}

function arrayField(payload) {
  if (!payload || typeof payload !== 'object') return null;
  for (const key of ['items', 'posts', 'results', 'data']) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  return null;
}

function postsFrom(payload) {
  const list = Array.isArray(payload) ? payload : arrayField(payload);
  if (!list) throw invalidPayload('上游文章结果不是数组');
  return list.map(validatePost);
}

async function fetchPosts(publication, signal, ctx) {
  const payload = await callTool(
    ctx,
    FETCH_POSTS,
    { publication, sort: 'new', audience: 'all', limit: postLimit },
    signal
  );
  return postsFrom(payload);
}

function newsletterRef(publication) {
  return `${ADAPTER_ID}@newsletter=${encodeURIComponent(publication)}`;
}

function postRef(publication, key) {
  return `${ADAPTER_ID}@post=${encodeURIComponent(publication)}/${encodeURIComponent(key)}`;
}

function metricRef(publication) {
  return `${ADAPTER_ID}@metric=${encodeURIComponent(publication)}`;
}

function rssRef(publication) {
  return `${ADAPTER_ID}@rss-feed=${encodeURIComponent(publication)}`;
}

function publicationOf(post, fallback) {
  const value = post?.publicationUrl;
  return typeof value === 'string' && value.trim() ? value : fallback;
}

function linksForPosts(posts, fallback) {
  const links = {};
  for (const post of posts) {
    const key = identifierOf(post);
    const publication = publicationOf(post, fallback);
    links[`post_${encodeURIComponent(key)}`] = {
      ref: postRef(publication, key),
      text: String(post.title || key)
    };
  }
  return links;
}

function matchesPost(post, key) {
  return POST_FIELDS.some(field => post[field] != null && String(post[field]) === key);
}

function sumMetric(posts, field) {
  let total = 0;
  let seen = false;
  for (const post of posts) {
    const value = post[field];
    if (typeof value === 'number' && Number.isFinite(value)) {
      total += value;
      seen = true;
    }
  }
  return seen ? total : null;
}

function countUnknownAudience(posts) {
  return posts.filter(post => post.audience !== 'everyone' && post.audience !== 'only_paid').length;
}

function summarize(posts, publication) {
  return {
    publication,
    sampleSize: posts.length,
    freeCount: posts.filter(post => post.audience === 'everyone').length,
    paidCount: posts.filter(post => post.audience === 'only_paid').length,
    unknownAudienceCount: countUnknownAudience(posts),
    totalReactions: sumMetric(posts, 'reactionsCount'),
    totalComments: sumMetric(posts, 'commentsCount'),
    totalRestacks: sumMetric(posts, 'restacksCount')
  };
}

async function resolveNewsletter(publication, signal, ctx) {
  const posts = await fetchPosts(publication, signal, ctx);
  const links = linksForPosts(posts, publication);
  links.metric = { ref: metricRef(publication), text: '近期归档样本统计' };
  if (posts.some(post => post.sourceFeed === 'rss_feed')) {
    links['rss-feed'] = { ref: rssRef(publication), text: 'RSS 回退源' };
  }
  return { type: 'newsletter', data: summarize(posts, publication), links };
}

async function resolvePost(publication, key, signal, ctx) {
  const posts = await fetchPosts(publication, signal, ctx);
  const post = posts.find(item => matchesPost(item, key));
  if (!post) {
    throw failure(`在最新 ${posts.length} 篇文章中未找到该文章`, 'OBJECT_NOT_FOUND');
  }
  const canonical = publicationOf(post, publication);
  const links = {
    newsletter: { ref: newsletterRef(canonical), text: canonical },
    metric: { ref: metricRef(canonical), text: '出版物近期样本统计' }
  };
  if (post.sourceFeed === 'rss_feed') {
    links['rss-feed'] = { ref: rssRef(canonical), text: 'RSS 回退源' };
  }
  return { type: 'post', data: post, links };
}

async function resolveMetric(publication, signal, ctx) {
  const data = await callTool(
    ctx,
    PUBLICATION_STATS,
    { publication, sampleSize: postLimit },
    signal
  );
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw invalidPayload('上游统计结果不是对象');
  }
  return {
    type: 'metric',
    data,
    links: { newsletter: { ref: newsletterRef(publication), text: publication } }
  };
}

function originFrom(candidate) {
  if (typeof candidate !== 'string' || !candidate.trim()) return null;
  const looksLikeDomain = /^[^\s/]+\.[^\s/]+/.test(candidate);
  const raw = candidate.includes('://') ? candidate : (looksLikeDomain ? `https://${candidate}` : null);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : null;
  } catch {
    return null;
  }
}

function feedUrlOf(publication, items) {
  const candidates = [
    ...items.map(item => item.publicationUrl),
    publication,
    ...items.map(item => item.url)
  ];
  for (const candidate of candidates) {
    const origin = originFrom(candidate);
    if (origin) return `${origin}/feed`;
  }
  return null;
}

async function resolveRssFeed(publication, signal, ctx) {
  const posts = await fetchPosts(publication, signal, ctx);
  const items = posts.filter(post => post.sourceFeed === 'rss_feed');
  if (!items.length) {
    throw failure('上游本次未返回 RSS 回退记录（sourceFeed=rss_feed），无法确认 RSS 源', 'OBJECT_NOT_FOUND');
  }
  const links = linksForPosts(items, publication);
  links.newsletter = { ref: newsletterRef(publication), text: publication };
  return {
    type: 'rss-feed',
    data: {
      publication,
      feedUrl: feedUrlOf(publication, items),
      itemCount: items.length,
      items
    },
    links
  };
}
