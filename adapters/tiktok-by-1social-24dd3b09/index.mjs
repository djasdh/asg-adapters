const ADAPTER_ID = 'tiktok-by-1social-24dd3b09';

function errorWithCode(message, code) {
  return Object.assign(new Error(message), { code });
}

function upstreamError(message, fallback = 'OBJECT_UPSTREAM_ERROR') {
  const text = String(message || '1Social 上游读取失败');
  if (/auth|oauth|unauthor|login|token|credential|forbidden|\b401\b|\b403\b|未授权|认证|登录|令牌/i.test(text)) {
    return errorWithCode(text, 'OBJECT_AUTH_REQUIRED');
  }
  if (/not[\s_-]?found|no such|not exist|未找到|不存在/i.test(text)) {
    return errorWithCode(text, 'OBJECT_NOT_FOUND');
  }
  return errorWithCode(text, fallback);
}

function textFrom(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter(part => part?.type === 'text' && typeof part.text === 'string')
    .map(part => part.text)
    .join('\n')
    .trim();
}

function payload(result) {
  if (result?.isError) throw upstreamError(textFrom(result));
  if (result?.structuredContent != null) return result.structuredContent;
  const text = textFrom(result);
  if (!text) throw errorWithCode('1Social 返回空结果', 'OBJECT_UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    throw errorWithCode('1Social 返回了无法解析的结果', 'OBJECT_UPSTREAM_ERROR');
  }
}

async function call(ctx, tool, args) {
  try {
    return await ctx.mcp.call(tool, args);
  } catch (err) {
    throw upstreamError(err?.message);
  }
}

function arrayField(data, names) {
  for (const name of names) {
    if (Array.isArray(data?.[name])) return data[name];
  }
  return null;
}

function accountId(account) {
  return account?.id ?? account?.channelId ?? account?.channel_id ?? account?.accountId ?? account?.account_id;
}

function pickAccount(rows, id) {
  return rows.find(row => String(accountId(row)) === id) ?? null;
}

function postId(post) {
  return post?.id ?? post?.postId ?? post?.post_id;
}

function pickPost(data, id) {
  if (data?.post && typeof data.post === 'object') return data.post;
  if (data?.id != null && String(postId(data)) === id) return data;
  for (const field of ['posts', 'items', 'results']) {
    const rows = data?.[field];
    if (!Array.isArray(rows)) continue;
    const hit = rows.find(row => String(postId(row)) === id);
    if (hit) return hit;
  }
  return null;
}

async function resolveChannel(id, ctx) {
  const data = payload(await call(ctx, 'list_accounts', {}));
  const rows = arrayField(data, ['accounts', 'channels', 'items']);
  if (!rows) throw errorWithCode('无法识别 1Social 账户列表响应', 'OBJECT_UPSTREAM_ERROR');
  const account = pickAccount(rows, id);
  if (!account) throw errorWithCode('未找到该频道', 'OBJECT_NOT_FOUND');
  return { type: 'channel', data: account };
}

async function resolvePost(id, ctx) {
  const data = payload(await call(ctx, 'list_posts', { postId: id }));
  const post = pickPost(data, id);
  if (!post) throw errorWithCode('未找到该帖子', 'OBJECT_NOT_FOUND');
  return { type: 'post', data: post };
}

export async function resolve(address, _options, ctx) {
  const match = /^(channel|post)=([^\s]+)$/.exec(String(address));
  if (!match) throw errorWithCode('未知地址', 'OBJECT_INVALID_REF');
  return match[1] === 'channel'
    ? resolveChannel(match[2], ctx)
    : resolvePost(match[2], ctx);
}
