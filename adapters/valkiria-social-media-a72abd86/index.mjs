const ADAPTER_ID = 'valkiria-social-media-a72abd86';
const TOOL = 'smm_posts_list';
const PAGE_SIZE = 50;
const LIST_KEYS = ['posts', 'items', 'results', 'rows', 'data'];
const POST_RE = /^post=([1-9]\d{0,8})$/;
const COLLECTION_RE = /^collection=posts(?:;page=([1-9]\d{0,8}))?$/;

function failure(message, code) {
  return Object.assign(new Error(message), { code });
}

function oneLine(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

function resultText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content.map((part) => (typeof part?.text === 'string' ? part.text : '')).join(' ');
}

function upstreamFailure(result) {
  const message = oneLine(resultText(result)) || '上游返回错误';
  const authProblem = /unauthor|authenticat|oauth|forbidden|401|403/i.test(message);
  return failure(message, authProblem ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR');
}

function parsePayload(result) {
  if (result?.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = resultText(result);
  if (!text) throw failure('上游响应为空', 'UPSTREAM_INVALID_RESPONSE');
  try {
    return JSON.parse(text);
  } catch {
    throw failure('上游响应不是 JSON', 'UPSTREAM_INVALID_RESPONSE');
  }
}

function listFrom(payload, depth = 0) {
  if (Array.isArray(payload)) return payload;
  if (depth > 1 || !payload || typeof payload !== 'object') return null;
  for (const key of LIST_KEYS) {
    const value = payload[key];
    const found = Array.isArray(value) ? value : listFrom(value, depth + 1);
    if (found) return found;
  }
  return null;
}

async function fetchPosts(ctx) {
  const result = await ctx.mcp.call(TOOL, {});
  if (!result || result.isError) throw upstreamFailure(result);
  const posts = listFrom(parsePayload(result));
  if (!posts) throw failure('上游响应中未找到帖子列表', 'UPSTREAM_INVALID_RESPONSE');
  return posts;
}

function textPart(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return oneLine(value);
}

function summarize(item) {
  if (item === null || item === undefined) return '';
  if (typeof item !== 'object') return oneLine(item).slice(0, 200);
  const keys = ['title', 'caption', 'text', 'content', 'name', 'summary', 'id', 'post_id'];
  const parts = [];
  for (const key of keys) {
    const value = textPart(item[key]);
    if (value && !parts.includes(value)) parts.push(value);
  }
  if (parts.length) return parts.join(' · ').slice(0, 240);
  try {
    return oneLine(JSON.stringify(item)).slice(0, 200);
  } catch {
    return '';
  }
}

function itemData(item) {
  if (item && typeof item === 'object' && !Array.isArray(item)) return item;
  return { value: item ?? null };
}

async function resolvePost(index, ctx) {
  const posts = await fetchPosts(ctx);
  if (index > posts.length) throw failure(`未找到序号为 ${index} 的帖子`, 'OBJECT_NOT_FOUND');
  return { type: 'post', data: itemData(posts[index - 1]) };
}

function collectionLinks(page, start, total) {
  const links = {};
  if (page > 1) links.prev = { ref: `${ADAPTER_ID}@collection=posts;page=${page - 1}` };
  if (start + PAGE_SIZE < total) links.next = { ref: `${ADAPTER_ID}@collection=posts;page=${page + 1}` };
  return links;
}

async function resolveCollection(page, ctx) {
  const posts = await fetchPosts(ctx);
  const start = (page - 1) * PAGE_SIZE;
  const slice = posts.slice(start, start + PAGE_SIZE);
  const items = slice.map((post, offset) => {
    const index = start + offset + 1;
    return { ref: `${ADAPTER_ID}@post=${index}`, text: summarize(post) || `帖子 ${index}` };
  });
  const data = { items, page, pageSize: PAGE_SIZE, total: posts.length };
  return { type: 'collection', data, links: collectionLinks(page, start, posts.length) };
}

export async function resolve(address, { signal, version }, ctx) {
  const postMatch = POST_RE.exec(address);
  if (postMatch) return resolvePost(Number(postMatch[1]), ctx);
  const collectionMatch = COLLECTION_RE.exec(address);
  if (collectionMatch) {
    return resolveCollection(Number(collectionMatch[1] || 1), ctx);
  }
  throw failure('未知地址', 'OBJECT_INVALID_REF');
}
