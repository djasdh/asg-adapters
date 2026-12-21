const SOURCE = 'wechat_articles_jj_read_article';
const ARTICLE_HOST = 'mp.weixin.qq.com';
const NOT_FOUND_PATTERN = /(not\s*found|\b404\b|does\s+not\s+exist|deleted|removed|inaccessible|不存在|已删除|无法访问|找不到)/i;

function objectError(message, code) {
  return Object.assign(new Error(message), { code });
}

function invalidRef(message) {
  throw objectError(message, 'OBJECT_INVALID_REF');
}

function decodeArticleUrl(raw) {
  const value = raw.trim();
  if (!value) invalidRef('缺少文章 URL');
  if (/^https?:\/\//i.test(value)) return value;
  try {
    return decodeURIComponent(value);
  } catch {
    invalidRef('文章 URL 的百分号编码无效');
  }
}

function parseArticleRef(address) {
  if (typeof address !== 'string') invalidRef('地址必须是字符串');
  const match = /^article=(\S+)$/.exec(address.trim());
  if (!match) invalidRef('地址应形如 article=<文章URL>');
  const candidate = decodeArticleUrl(match[1]);
  let url;
  try {
    url = new URL(candidate);
  } catch {
    invalidRef('文章 URL 无法解析');
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    invalidRef('文章 URL 必须使用 http 或 https');
  }
  if (url.hostname.toLowerCase() !== ARTICLE_HOST || url.port) {
    invalidRef('仅支持 mp.weixin.qq.com 且不带自定义端口的文章链接');
  }
  if (!/^\/s(?:\/|$)/.test(url.pathname)) {
    invalidRef('不是受支持的微信公众号文章路径');
  }
  url.protocol = 'https:';
  url.hash = '';
  return url.href;
}

function responseText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text);
}

function upstreamFailure(result) {
  const text = responseText(result).join('\n').trim();
  const detail = text.replace(/^Error:\s*/i, '') || '上游工具返回错误';
  const code = NOT_FOUND_PATTERN.test(detail) ? 'OBJECT_NOT_FOUND' : 'OBJECT_UNAVAILABLE';
  return objectError(`文章读取失败：${detail}`, code);
}

function extractArticle(result) {
  if (!result || result.isError) throw upstreamFailure(result);
  const texts = responseText(result).filter((text) => text.trim());
  if (!texts.length) {
    throw objectError('上游未返回文章文本', 'OBJECT_UNAVAILABLE');
  }
  if (/^\s*Error:/i.test(texts[0])) throw upstreamFailure(result);
  return texts.join('\n\n').trim();
}

export async function resolve(address, _options, ctx) {
  const url = parseArticleRef(address);
  let result;
  try {
    result = await ctx.mcp.call(SOURCE, { url });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw objectError(`文章读取失败：${detail}`, 'OBJECT_UNAVAILABLE');
  }
  const content = extractArticle(result);
  return { type: 'article', data: { url, content } };
}
