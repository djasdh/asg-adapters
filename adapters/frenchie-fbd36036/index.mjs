const TOOLS = {
  file: 'extract_to_markdown',
  image: 'ocr_to_markdown',
  transcript: 'transcribe_to_markdown'
};

function makeError(message, code) {
  return Object.assign(new Error(message), {code});
}

function invalidRef() {
  return makeError('地址应为 file=、image= 或 transcript=，后接 URL 编码的 HTTPS 源地址', 'OBJECT_INVALID_REF');
}

function decodeSource(raw) {
  let source;
  try {
    source = decodeURIComponent(raw);
    const parsed = new URL(source);
    if (parsed.protocol !== 'https:') throw new Error('protocol');
  } catch {
    throw invalidRef();
  }
  return source;
}

function contentText(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  return blocks
    .filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n\n');
}

function upstreamError(result) {
  const message = contentText(result).replace(/\s+/g, ' ').trim() || '上游工具返回错误';
  const authPattern = /unauthori[sz]ed|401|api[_ -]?key|credential|bearer/i;
  const code = authPattern.test(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR';
  return makeError(message.slice(0, 300), code);
}

function extractPayload(result) {
  if (result?.isError) throw upstreamError(result);
  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object' && Object.keys(structured).length > 0) {
    return structured;
  }
  const text = contentText(result).trim();
  if (!text) throw makeError('上游未返回可用内容', 'OBJECT_UPSTREAM_EMPTY');
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch {
    // 非 JSON 文本按 Markdown 处理。
  }
  return {markdown: text};
}

function pickText(payload) {
  for (const key of ['markdown', 'transcript', 'text', 'content']) {
    if (typeof payload[key] === 'string' && payload[key].trim()) return payload[key];
  }
  return null;
}

function buildData(type, source, payload) {
  const data = {source_url: source, result: payload};
  const text = pickText(payload);
  if (text !== null) data[type === 'transcript' ? 'transcript' : 'markdown'] = text;
  return data;
}

export async function resolve(address, _options, ctx) {
  const match = /^(file|image|transcript)=(.+)$/.exec(address);
  if (!match) throw invalidRef();
  const type = match[1];
  const source = decodeSource(match[2]);
  const result = await ctx.mcp.call(TOOLS[type], {source_url: source});
  const payload = extractPayload(result);
  return {type, data: buildData(type, source, payload)};
}
