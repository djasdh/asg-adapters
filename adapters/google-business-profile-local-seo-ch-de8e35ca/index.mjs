const SOURCES = Object.freeze({
  profile: 'gbp_find_google_profile',
  post: 'gbp_check_post',
  review: 'gbp_read_site_reviews',
});

function refError(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function decodePart(value, label) {
  if (!value) throw refError(`${label} 不能为空`);
  try {
    return decodeURIComponent(value);
  } catch {
    throw refError(`${label} 不是有效的 URL 编码`);
  }
}

function parseWebsite(value) {
  const website = decodePart(value, 'website');
  let url;
  try {
    url = new URL(website);
  } catch {
    throw refError('website 不是有效网址');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw refError('website 仅支持 http 或 https');
  }
  return url.href;
}

function parseAddress(address) {
  const match = /^(profile|post|review)=([\s\S]+)$/.exec(String(address ?? ''));
  if (!match) throw refError('未知地址，应为 profile=、post= 或 review=');
  const [, type, body] = match;

  if (type === 'post') {
    if (!body.startsWith('text=')) throw refError('post 地址需使用 text=');
    return { type, args: { text: decodePart(body.slice(5), 'text') } };
  }

  if (!body.startsWith('website=')) throw refError(`${type} 地址需使用 website=`);
  return { type, args: { website: parseWebsite(body.slice(8)) } };
}

function parseContentJson(result) {
  const part = Array.isArray(result.content)
    ? result.content.find((item) => item?.type === 'text' && typeof item.text === 'string')
    : null;
  if (!part) throw new Error('上游响应缺少文本内容');
  try {
    return JSON.parse(part.text);
  } catch {
    throw new Error('上游响应文本不是有效 JSON');
  }
}

function readObject(result) {
  const data = result.structuredContent ?? parseContentJson(result);
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('上游响应不是 JSON 对象');
  }
  return data;
}

async function callSource(ctx, source, args) {
  const result = await ctx.mcp.call(source, args);
  if (!result || result.isError) {
    const detail = result?.content?.find?.((item) => item?.type === 'text')?.text;
    const suffix = typeof detail === 'string' && detail.trim() ? `：${detail.slice(0, 300)}` : '';
    throw Object.assign(new Error(`上游读取失败${suffix}`), { code: 'UPSTREAM_ERROR' });
  }
  return readObject(result);
}

export async function resolve(address, _options, ctx) {
  const { type, args } = parseAddress(address);
  if (type === 'profile') {
    return { type, data: await callSource(ctx, SOURCES.profile, args) };
  }
  if (type === 'review') {
    return { type, data: await callSource(ctx, SOURCES.review, args) };
  }
  return { type, data: await callSource(ctx, SOURCES.post, args) };
}
