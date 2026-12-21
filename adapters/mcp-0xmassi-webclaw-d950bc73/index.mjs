const SCRAPE_SOURCE = 'webclaw_scrape';
const CONTENT_KEYS = ['markdown', 'content', 'text', 'body', 'html'];

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function parseAddress(address) {
  const match = /^document=(.+)$/.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '地址应为 document=<http(s) URL>');

  let raw = match[1].trim();
  if (/^https?%3A/i.test(raw)) {
    try {
      raw = decodeURIComponent(raw);
    } catch {
      throw fail('OBJECT_INVALID_REF', 'URL 编码无效');
    }
  }

  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw fail('OBJECT_INVALID_REF', '不是合法的 URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw fail('OBJECT_INVALID_REF', '仅支持 http/https URL');
  }
  return parsed.href;
}

function resultText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function upstreamError(result) {
  const message = (resultText(result) || '上游网页抓取失败').slice(0, 500);
  if (/\b(401|403)\b|unauthori[sz]ed|forbidden|api[ _-]?key/i.test(message)) {
    return fail('OBJECT_AUTH_REQUIRED', message);
  }
  if (/\b404\b|not found/i.test(message)) {
    return fail('OBJECT_NOT_FOUND', message);
  }
  return fail('OBJECT_UPSTREAM_ERROR', message);
}

function hasContent(payload) {
  return CONTENT_KEYS.some(
    (key) => typeof payload?.[key] === 'string' && payload[key].trim()
  );
}

function unwrapData(payload) {
  const nested = payload?.data;
  const isObject = nested && typeof nested === 'object' && !Array.isArray(nested);
  return isObject && !hasContent(payload) ? nested : payload;
}

function parsePayload(result) {
  if (result?.isError) throw upstreamError(result);

  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object' && !Array.isArray(structured)) {
    return unwrapData(structured);
  }

  const text = resultText(result);
  if (!text) throw fail('OBJECT_UPSTREAM_ERROR', '上游没有返回可用的网页内容');

  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return unwrapData(parsed);
    }
  } catch {
    // 纯文本正文按原样使用
  }
  return { content: text };
}

function contentOf(payload) {
  for (const key of CONTENT_KEYS) {
    const value = payload?.[key];
    if (typeof value === 'string' && value.trim()) return { value, key };
  }
  return null;
}

function formatOf(payload, found) {
  if (typeof payload.format === 'string' && payload.format.trim()) {
    return payload.format.trim();
  }
  if (found.key === 'markdown') return 'markdown';
  if (found.key === 'html') return 'html';
  return 'text';
}

function normalizeDocument(payload, requestedUrl) {
  const found = contentOf(payload);
  if (!found) throw fail('OBJECT_UPSTREAM_ERROR', '上游响应中没有正文内容');

  const sourceUrl =
    typeof payload.url === 'string' && payload.url.trim()
      ? payload.url
      : requestedUrl;

  const data = {
    url: sourceUrl,
    content: found.value,
    format: formatOf(payload, found)
  };

  const title =
    typeof payload.title === 'string' ? payload.title : payload.metadata?.title;
  if (typeof title === 'string' && title.trim()) data.title = title;

  const metadata = payload.metadata;
  if (metadata && typeof metadata === 'object' && !Array.isArray(metadata)) {
    data.metadata = metadata;
  }
  return data;
}

export async function resolve(address, { signal } = {}, ctx) {
  const url = parseAddress(address);
  const result = await ctx.mcp.call(SCRAPE_SOURCE, { url }, { signal });
  const payload = parsePayload(result);
  return { type: 'document', data: normalizeDocument(payload, url) };
}
