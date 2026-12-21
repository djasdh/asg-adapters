const AUTH_PATTERN = /api[ _-]?key|auth|credential|unauthori[sz]ed|not configured|missing/i;

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function decodePart(value, label) {
  try {
    return decodeURIComponent(value);
  } catch {
    return fail('OBJECT_INVALID_REF', `${label}编码无效`);
  }
}

function contentText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((item) => item && item.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n')
    .trim();
}

function parsePayload(result, label) {
  const text = contentText(result);
  if (result?.isError) {
    const message = text || `${label}失败`;
    fail(AUTH_PATTERN.test(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UNAVAILABLE', message);
  }
  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object' && !Array.isArray(structured) && Object.keys(structured).length > 0) {
    return structured;
  }
  if (!text) fail('OBJECT_UNAVAILABLE', `${label}未返回数据`);
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch {
    // 上游可能返回纯文本报告，保留原文。
  }
  return { report: text };
}

function validateHttpUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    fail('OBJECT_INVALID_REF', '页面地址不是有效 URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    fail('OBJECT_INVALID_REF', '页面地址仅支持 http 或 https');
  }
  return value;
}

async function resolvePage(encodedUrl, ctx) {
  const url = validateHttpUrl(decodePart(encodedUrl, '页面地址'));
  const result = await ctx.mcp.call('geoseo_46413571_audit_page', { url });
  return { type: 'page', data: parsePayload(result, '页面审计') };
}

async function resolveCitation(match, ctx) {
  const domain = match[1].toLowerCase();
  const question = decodePart(match[2], '问题').trim();
  if (!question) fail('OBJECT_INVALID_REF', '问题不能为空');
  const result = await ctx.mcp.call('geoseo_46413571_multi_llm_citation_check', {
    questions: [question],
    target_domain: domain
  });
  return { type: 'citation', data: parsePayload(result, '引用检查') };
}

export async function resolve(address, { signal, version }, ctx) {
  const page = /^page=(.+)$/.exec(address);
  if (page) return resolvePage(page[1], ctx);

  const citation = /^citation=([a-z0-9.-]+)\?q=(.+)$/i.exec(address);
  if (citation) return resolveCitation(citation, ctx);

  fail('OBJECT_INVALID_REF', '未知地址，仅支持 page 与 citation');
}
