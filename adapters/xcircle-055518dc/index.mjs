const ADAPTER = 'xcircle-055518dc';

const SOURCES = {
  profile: 'xcircle_055518dc_lookup_x_profile',
  post: 'xcircle_055518dc_lookup_x_post',
  thread: 'xcircle_055518dc_export_x_thread'
};

function invalidRef(message = '未知或不支持的 XCircle 地址') {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function extractText(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  return parts
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join('\n')
    .trim();
}

function toolError(result) {
  const message = extractText(result) || 'XCircle 上游工具返回错误';
  const lower = message.toLowerCase();
  let code;
  if (/(not[ _-]?found|no such|404|不存在|找不到)/.test(lower)) {
    code = 'OBJECT_NOT_FOUND';
  } else if (/(unauthorized|forbidden|auth|401|403|登录|权限)/.test(lower)) {
    code = 'OBJECT_AUTH_REQUIRED';
  }
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function decodeResult(result) {
  if (result?.structuredContent != null) return result.structuredContent;
  const text = extractText(result);
  if (!text) throw new Error('XCircle 上游未返回数据');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('XCircle 上游返回无法解析的数据');
  }
  if (data == null || typeof data !== 'object') {
    throw new Error('XCircle 上游返回格式异常');
  }
  return data;
}

async function callTool(ctx, source, args, signal) {
  const result = await ctx.mcp.call(source, args, { signal });
  if (result?.isError) throw toolError(result);
  return decodeResult(result);
}

function parseHandle(raw) {
  const match = /^@?([A-Za-z0-9_]{1,15})$/.exec(raw);
  if (!match) throw invalidRef('XCircle 账号名无效');
  return match[1];
}

function parseStatusUrl(raw) {
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    throw invalidRef('XCircle 帖子链接无效');
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const hosts = ['x.com', 'twitter.com', 'mobile.twitter.com', 'm.twitter.com'];
  if (!hosts.includes(host)) throw invalidRef('仅支持 x.com 或 twitter.com 的公开帖子链接');
  const match = /^\/([A-Za-z0-9_]{1,15})\/status(?:es)?\/(\d+)\/?$/.exec(url.pathname);
  if (!match) throw invalidRef('XCircle 帖子链接格式无效');
  return {
    url: `https://x.com/${match[1]}/status/${match[2]}`,
    handle: match[1]
  };
}

export async function resolve(address, { signal } = {}, ctx) {
  if (typeof address !== 'string') throw invalidRef();
  const equalAt = address.indexOf('=');
  if (equalAt <= 0) throw invalidRef();
  const kind = address.slice(0, equalAt);
  const value = address.slice(equalAt + 1);

  if (kind === 'profile') {
    const handle = parseHandle(value);
    const data = await callTool(ctx, SOURCES.profile, { username: `@${handle}` }, signal);
    return { type: 'profile', data };
  }

  if (kind === 'post') {
    const target = parseStatusUrl(value);
    const data = await callTool(ctx, SOURCES.post, { url: target.url }, signal);
    return {
      type: 'post',
      data,
      links: {
        author: {
          ref: `${ADAPTER}@profile=${target.handle}`,
          text: `@${target.handle}`
        }
      }
    };
  }

  if (kind === 'thread') {
    const target = parseStatusUrl(value);
    const data = await callTool(ctx, SOURCES.thread, { url: target.url }, signal);
    return {
      type: 'thread',
      data,
      links: {
        author: {
          ref: `${ADAPTER}@profile=${target.handle}`,
          text: `@${target.handle}`
        }
      }
    };
  }

  throw invalidRef('未知的 XCircle 对象类型');
}
