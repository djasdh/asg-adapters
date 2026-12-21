const ADAPTER = 'saypage-9cab18be';

const TOOL = {
  account: 'saypage_get_account',
  posts: 'saypage_list_instagram_posts',
  post: 'saypage_get_instagram_post',
  comments: 'saypage_list_instagram_comments'
};

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function textOf(result) {
  if (!result) return '';
  if (typeof result.content === 'string') return result.content;
  if (!Array.isArray(result.content)) return '';
  const item = result.content.find((part) => part && part.type === 'text' && typeof part.text === 'string');
  return item ? item.text : '';
}

function classifyError(message) {
  const text = String(message || '').toLowerCase();
  if (/auth|unauthor|forbidden|sign.?in|log.?in|token|connect.*instagram|not connected/.test(text)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/not found|no post|does not exist|不存在|未找到|找不到/.test(text)) {
    return 'OBJECT_NOT_FOUND';
  }
  return 'UPSTREAM_ERROR';
}

function parseResult(result) {
  if (!result || result.isError) {
    const message = textOf(result) || 'Saypage 上游调用失败';
    throw fail(classifyError(message), message);
  }
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = textOf(result);
  if (!text) throw fail('UPSTREAM_ERROR', 'Saypage 返回空响应');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('UPSTREAM_ERROR', 'Saypage 返回的文本不是 JSON');
  }
}

async function callTool(ctx, key, args) {
  const result = await ctx.mcp.call(key, args);
  return parseResult(result);
}

function decodePart(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw fail('OBJECT_INVALID_REF', '地址中的编码无效');
  }
}

function postIdOf(post) {
  const id = post && post.provider_media_id;
  if (typeof id !== 'string' && typeof id !== 'number') return null;
  const text = String(id).trim();
  return text || null;
}

function extractPosts(data) {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.posts)) return data.posts;
  throw fail('UPSTREAM_ERROR', '帖子列表响应缺少 posts 字段');
}

function extractComments(data) {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.comments)) return data.comments;
  throw fail('UPSTREAM_ERROR', '评论响应缺少 comments 字段');
}

function isStory(post) {
  if (!post) return false;
  const values = [post.type, post.media_type, post.media_product_type]
    .filter((value) => typeof value === 'string')
    .map((value) => value.toLowerCase());
  return values.includes('story') || values.includes('stories');
}

function compact(value, max) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function postLabel(post) {
  const caption = typeof post.caption === 'string' ? compact(post.caption, 120) : '';
  const kind = typeof post.media_product_type === 'string' ? post.media_product_type : '';
  const when = typeof post.published_at === 'string' ? post.published_at : '';
  return [kind, when, caption].filter(Boolean).join(' · ') || 'Instagram 帖子';
}

function postRef(id) {
  return `${ADAPTER}@post=${encodeURIComponent(id)}`;
}

function commentRef(id, cursor) {
  const base = `${ADAPTER}@comment=post:${encodeURIComponent(id)}`;
  return cursor ? `${base}&cursor=${encodeURIComponent(cursor)}` : base;
}

async function newestPostId(ctx) {
  const data = await callTool(ctx, TOOL.posts, { limit: 10 });
  const posts = extractPosts(data).filter((post) => postIdOf(post));
  if (posts.length === 0) throw fail('OBJECT_NOT_FOUND', '账号没有可读取的帖子');
  const preferred = posts.find((post) => !isStory(post)) || posts[0];
  return postIdOf(preferred);
}

async function readPost(ctx, id) {
  const data = await callTool(ctx, TOOL.post, { provider_media_id: id });
  const post = data && data.post ? data.post : data;
  if (!post || typeof post !== 'object' || Array.isArray(post)) {
    throw fail('OBJECT_NOT_FOUND', '未找到指定帖子');
  }
  return post;
}

async function resolveProfile(ctx) {
  const data = await callTool(ctx, TOOL.account, {});
  const account = data && data.account ? data.account : data;
  if (!account || typeof account !== 'object' || Array.isArray(account)) {
    throw fail('UPSTREAM_ERROR', '账号响应为空');
  }
  return {
    type: 'profile',
    data: account,
    links: {
      posts: {
        ref: `${ADAPTER}@collection=posts`,
        text: '账号帖子分页集合'
      }
    }
  };
}

async function resolveCollection(address, ctx) {
  const match = /^collection=posts(?:&cursor=([^&]+))?$/.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '未知集合地址');
  const args = { limit: 20 };
  if (match[1]) args.cursor = decodePart(match[1]);
  const data = await callTool(ctx, TOOL.posts, args);
  const items = extractPosts(data).map((post) => {
    const id = postIdOf(post);
    if (!id) throw fail('UPSTREAM_ERROR', '帖子缺少 provider_media_id');
    return { ref: postRef(id), text: postLabel(post) };
  });
  const result = { type: 'collection', data: { items } };
  if (data && data.next_cursor) {
    result.links = {
      next: {
        ref: `${ADAPTER}@collection=posts&cursor=${encodeURIComponent(data.next_cursor)}`,
        text: '下一页帖子'
      }
    };
  }
  return result;
}

async function resolvePost(address, ctx) {
  const match = /^post=([^&]+)$/.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '帖子地址格式错误');
  const selector = match[1];
  const id = selector === 'latest' ? await newestPostId(ctx) : decodePart(selector);
  if (!id) throw fail('OBJECT_INVALID_REF', '帖子标识为空');
  const post = await readPost(ctx, id);
  return {
    type: 'post',
    data: post,
    links: {
      comments: {
        ref: commentRef(id, null),
        text: '该帖评论页'
      }
    }
  };
}

async function resolveComment(address, ctx) {
  const match = /^comment=post:([^&]+)(?:&cursor=([^&]+))?$/.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '评论地址格式错误');
  const selector = match[1];
  const id = selector === 'latest' ? await newestPostId(ctx) : decodePart(selector);
  if (!id) throw fail('OBJECT_INVALID_REF', '帖子标识为空');
  const args = { provider_media_id: id };
  if (match[2]) args.cursor = decodePart(match[2]);
  const data = await callTool(ctx, TOOL.comments, args);
  const comments = extractComments(data);
  const links = {
    post: {
      ref: postRef(id),
      text: '所属帖子'
    }
  };
  if (data && data.next_cursor) {
    links.next = {
      ref: commentRef(id, data.next_cursor),
      text: '下一页评论'
    };
  }
  return {
    type: 'comment',
    data: { provider_media_id: id, comments },
    links
  };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw fail('OBJECT_INVALID_REF', '地址必须是字符串');
  if (address === 'profile=me') return resolveProfile(ctx);
  if (address.startsWith('collection=posts')) return resolveCollection(address, ctx);
  if (address.startsWith('post=')) return resolvePost(address, ctx);
  if (address.startsWith('comment=post:')) return resolveComment(address, ctx);
  throw fail('OBJECT_INVALID_REF', '未知地址');
}
