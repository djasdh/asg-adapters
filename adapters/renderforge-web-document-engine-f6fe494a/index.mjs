const ADAPTER_ID = 'renderforge-web-document-engine-f6fe494a';

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function textOf(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  return blocks
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n');
}

function maybeJson(text) {
  if (!text.trim()) return null;
  try {
    const value = JSON.parse(text);
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}

function decodePart(raw, kind) {
  if (!raw) throw fail('OBJECT_INVALID_REF', '对象地址缺少取值');
  const rawUrl = kind === 'url' && /^https?:\/\//i.test(raw);
  try {
    return rawUrl ? raw : decodeURIComponent(raw);
  } catch {
    throw fail('OBJECT_INVALID_REF', '对象地址中的百分号编码无效');
  }
}

function parseUrl(raw) {
  let url;
  try {
    url = new URL(decodePart(raw, 'url'));
  } catch (error) {
    if (error?.code) throw error;
    throw fail('OBJECT_INVALID_REF', '地址必须是有效的 HTTP(S) URL');
  }
  if (!/^https?:$/.test(url.protocol)) {
    throw fail('OBJECT_INVALID_REF', '仅支持 HTTP(S) URL');
  }
  return url.href;
}

function parseEmail(raw) {
  const email = decodePart(raw, 'email').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw fail('OBJECT_INVALID_REF', 'email 地址格式无效');
  }
  return email;
}

async function invoke(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    throw fail('OBJECT_UPSTREAM_ERROR', `调用 ${tool} 失败：${error?.message || '未知错误'}`);
  }
  if (!result?.isError) return result;
  const message = textOf(result) || '上游未提供错误详情';
  const code = /api.?key|unauthor|forbidden|401|403|auth/i.test(message)
    ? 'OBJECT_AUTH_REQUIRED'
    : 'OBJECT_UPSTREAM_ERROR';
  throw fail(code, `${tool} 调用失败：${message.slice(0, 300)}`);
}

function jsonPayload(result, tool) {
  if (isObject(result.structuredContent)) return result.structuredContent;
  const parsed = maybeJson(textOf(result));
  if (parsed) return parsed;
  throw fail('OBJECT_INVALID_RESPONSE', `${tool} 未返回可解析的 JSON 对象`);
}

function extractDocument(result) {
  const structured = result.structuredContent;
  const parsed = isObject(structured) ? structured : maybeJson(textOf(result));
  if (isObject(parsed) && typeof parsed.markdown === 'string' && parsed.markdown.trim()) {
    return parsed;
  }
  const text = textOf(result);
  if (!parsed && text.trim()) return { markdown: text };
  throw fail('OBJECT_INVALID_RESPONSE', 'url_to_markdown 未返回 Markdown 正文');
}

function hasPdfBase64(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return /^JVBERi/.test(trimmed) || /^data:application\/pdf;base64,/i.test(trimmed);
}

function extractPdf(result) {
  const data = jsonPayload(result, 'html_to_pdf');
  if (Object.values(data).some(hasPdfBase64)) return data;
  throw fail('OBJECT_INVALID_RESPONSE', 'html_to_pdf 响应中未找到 Base64 PDF');
}

async function fetchDocument(raw, ctx) {
  const url = parseUrl(raw);
  const result = await invoke(ctx, 'url_to_markdown', { url });
  return { type: 'document', data: extractDocument(result) };
}

async function fetchContact(raw, ctx) {
  const url = parseUrl(raw);
  const result = await invoke(ctx, 'extract_contacts', { url });
  return { type: 'contact', data: jsonPayload(result, 'extract_contacts') };
}

async function fetchEmail(raw, ctx) {
  const email = parseEmail(raw);
  const result = await invoke(ctx, 'verify_email', { email });
  return { type: 'email', data: jsonPayload(result, 'verify_email') };
}

async function fetchPdf(raw, ctx) {
  const url = parseUrl(raw);
  const result = await invoke(ctx, 'html_to_pdf', { url });
  return { type: 'pdf', data: extractPdf(result) };
}

const ROUTES = [
  ['document=', fetchDocument],
  ['contact=', fetchContact],
  ['email=', fetchEmail],
  ['pdf=', fetchPdf],
];

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') {
    throw fail('OBJECT_INVALID_REF', `无效的 ${ADAPTER_ID} 对象地址`);
  }
  for (const [prefix, handler] of ROUTES) {
    if (address.startsWith(prefix)) {
      return handler(address.slice(prefix.length), ctx);
    }
  }
  throw fail('OBJECT_INVALID_REF', `未知的 ${ADAPTER_ID} 对象地址`);
}
