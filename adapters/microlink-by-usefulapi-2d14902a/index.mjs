const ADAPTER = 'microlink-by-usefulapi-2d14902a';

const TOOLS = {
  'web-page': 'microlink_metadata',
  screenshot: 'microlink_screenshot',
  pdf: 'microlink_pdf',
};

function fail(message, code) {
  return Object.assign(new Error(message), code ? { code } : {});
}

function parseAddress(address) {
  const match = /^(web-page|screenshot|pdf)=(.+)$/.exec(address);
  if (!match) throw fail('未知地址，应为 web-page、screenshot 或 pdf 加 URL 编码的网页地址', 'OBJECT_INVALID_REF');

  let raw;
  try {
    raw = decodeURIComponent(match[2]);
  } catch {
    throw fail('地址中的 URL 编码无效', 'OBJECT_INVALID_REF');
  }

  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw fail('地址不是有效 URL', 'OBJECT_INVALID_REF');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw fail('仅支持 http 或 https 网页地址', 'OBJECT_INVALID_REF');
  }
  return { type: match[1], url: parsed.href };
}

function upstreamError(result) {
  const text = Array.isArray(result?.content)
    ? result.content.map((c) => (typeof c?.text === 'string' ? c.text : '')).join(' ').trim()
    : '';
  const message = text || '上游未说明失败原因';
  if (/oauth|unauthori[sz]ed|not authenticated|api[ _-]?key|login|sign[ -]?in|credential|\b401\b/i.test(message)) {
    return fail(`需要登录或有效的 Microlink 凭据：${message}`, 'OBJECT_AUTH_REQUIRED');
  }
  return fail(`上游读取失败：${message}`);
}

function payloadOf(result) {
  if (result?.isError) throw upstreamError(result);
  if (result?.structuredContent != null) return result.structuredContent;

  const textPart = Array.isArray(result?.content)
    ? result.content.find((c) => c?.type === 'text')
    : undefined;
  if (typeof textPart?.text !== 'string' || !textPart.text.trim()) {
    throw fail('上游未返回可解析的数据', 'OBJECT_INVALID_RESPONSE');
  }
  try {
    return JSON.parse(textPart.text);
  } catch {
    throw fail('上游返回的文本不是 JSON', 'OBJECT_INVALID_RESPONSE');
  }
}

function relatedLinks(type, url) {
  const encoded = encodeURIComponent(url);
  if (type === 'web-page') {
    return {
      screenshot: { ref: `${ADAPTER}@screenshot=${encoded}`, text: '该网页的截图' },
      pdf: { ref: `${ADAPTER}@pdf=${encoded}`, text: '该网页的 PDF' },
    };
  }
  return {
    web_page: { ref: `${ADAPTER}@web-page=${encoded}`, text: '该网页的元数据' },
  };
}

export async function resolve(address, { signal, version }, ctx) {
  const { type, url } = parseAddress(address);
  const result = await ctx.mcp.call(TOOLS[type], { url });
  const data = payloadOf(result);
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw fail('上游返回的数据不是对象', 'OBJECT_INVALID_RESPONSE');
  }
  return { type, data, links: relatedLinks(type, url) };
}
