const TOOL = 'read_page';
const REF_PATTERN = /^page=(.+)$/;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isAuthMessage(message) {
  return /(401|403|unauthori[sz]ed|forbidden|authentication|api[ _-]?key|invalid key|missing key)/i.test(message);
}

function parsePageAddress(address) {
  const match = typeof address === 'string' ? REF_PATTERN.exec(address) : null;
  if (!match) {
    throw fail('OBJECT_INVALID_REF', '页面引用应为 page=<URL 编码的 http(s) 地址>');
  }
  let raw;
  try {
    raw = decodeURIComponent(match[1]);
  } catch {
    throw fail('OBJECT_INVALID_REF', '页面引用中的 URL 编码无效');
  }
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw fail('OBJECT_INVALID_REF', '页面引用中的 URL 无效');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw fail('OBJECT_INVALID_REF', '仅支持 http 或 https 页面');
  }
  return parsed.href;
}

function extractText(result) {
  if (!Array.isArray(result.content)) return '';
  return result.content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n\n')
    .trim();
}

function textToData(text, url) {
  if (!text) return null;
  try {
    const parsed = JSON.parse(text);
    if (isRecord(parsed)) return { sourceUrl: url, ...parsed };
  } catch {
    // 非 JSON 文本按 Markdown 正文保留。
  }
  return { sourceUrl: url, markdown: text };
}

function toData(result, url) {
  const structured = result.structuredContent;
  if (isRecord(structured) && Object.keys(structured).length > 0) {
    return { sourceUrl: url, ...structured };
  }
  const data = textToData(extractText(result), url);
  if (!data) {
    throw fail('OBJECT_READ_FAILED', 'PrintFriendly 未返回可读取的正文');
  }
  return data;
}

function upstreamFailure(result) {
  const detail = extractText(result);
  const message = detail || '上游返回错误但未提供详情';
  const code = isAuthMessage(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_READ_FAILED';
  return fail(code, `PrintFriendly 读取失败：${message}`.slice(0, 500));
}

async function callUpstream(ctx, url) {
  try {
    return await ctx.mcp.call(TOOL, { url });
  } catch (err) {
    const message = err && err.message ? err.message : String(err);
    const code = isAuthMessage(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_READ_FAILED';
    throw fail(code, `PrintFriendly 调用失败：${message}`.slice(0, 500));
  }
}

export async function resolve(address, _options, ctx) {
  const url = parsePageAddress(address);
  const result = await callUpstream(ctx, url);
  if (!result || typeof result !== 'object') {
    throw fail('OBJECT_READ_FAILED', 'PrintFriendly 返回了无效响应');
  }
  if (result.isError) {
    throw upstreamFailure(result);
  }
  return {
    type: 'page',
    data: toData(result, url)
  };
}
