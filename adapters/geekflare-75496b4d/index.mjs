function refError(message = '页面地址无效，应为 page=<URL 编码后的 http(s) 地址>') {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function parseTarget(address) {
  const match = /^page=([^&]+)$/.exec(address);
  if (!match) throw refError();

  let decoded;
  try {
    decoded = decodeURIComponent(match[1]);
  } catch {
    throw refError();
  }

  let url;
  try {
    url = new URL(decoded);
  } catch {
    throw refError();
  }

  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) {
    throw refError('仅支持不带凭据的 http(s) 页面地址');
  }
  return url.href;
}

function upstreamText(result) {
  const parts = Array.isArray(result.content) ? result.content : [];
  return parts
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function extractContent(result) {
  if (result.structuredContent !== undefined) return result.structuredContent;
  const text = upstreamText(result);
  return text || null;
}

export async function resolve(address, _context, ctx) {
  const url = parseTarget(address);
  const result = await ctx.mcp.call('webScrape', {
    url,
    format: ['markdown']
  });

  if (result.isError) {
    const detail = upstreamText(result);
    const error = new Error(detail ? `Geekflare 抓取失败：${detail}` : 'Geekflare 抓取失败');
    error.code = 'UPSTREAM_ERROR';
    throw error;
  }

  const content = extractContent(result);
  if (content === null) {
    const error = new Error('Geekflare 返回了无法解析的空响应');
    error.code = 'OBJECT_INVALID_RESPONSE';
    throw error;
  }

  return {
    type: 'page',
    data: { url, content }
  };
}
