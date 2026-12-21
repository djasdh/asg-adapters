const ADDRESS_PATTERN = /^(article|filing|game)=([A-Za-z0-9][A-Za-z0-9._~-]{0,199})$/;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function resultText(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  const block = blocks.find((item) => item && typeof item.text === 'string');
  return block ? block.text : '';
}

function throwToolError(result) {
  const message = resultText(result) || String(result?.message || '上游调用失败');
  const lower = message.toLowerCase();
  if (/\bpro\b|subscription|subscriber|payment|forbidden|unauthori[sz]ed|\b401\b|\b403\b/.test(lower)) {
    throw fail('OBJECT_AUTH_REQUIRED', `需要 Game Industry Library Pro 订阅或有效凭据：${message}`);
  }
  if (/not[\s-]?found|\b404\b/.test(lower)) {
    throw fail('OBJECT_NOT_FOUND', `上游未找到对象：${message}`);
  }
  if (/rate|quota|too many|\b429\b/.test(lower)) {
    throw fail('OBJECT_RATE_LIMITED', `上游限流或配额不足：${message}`);
  }
  throw fail('OBJECT_UPSTREAM_ERROR', message);
}

function unwrapPayload(payload) {
  for (const key of ['document', 'entity', 'result', 'data']) {
    const inner = payload[key];
    if (inner && typeof inner === 'object' && !Array.isArray(inner)) return inner;
  }
  return payload;
}

function decodePayload(result) {
  if (result?.isError) throwToolError(result);
  let payload = result?.structuredContent;
  if (payload === undefined || payload === null) {
    const text = resultText(result);
    if (!text) throw fail('OBJECT_UPSTREAM_ERROR', '上游未返回可解析的数据');
    try {
      payload = JSON.parse(text);
    } catch {
      throw fail('OBJECT_UPSTREAM_ERROR', '上游返回的文本不是 JSON');
    }
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw fail('OBJECT_UPSTREAM_ERROR', '上游返回空数据或非对象数据');
  }
  return unwrapPayload(payload);
}

function parseAddress(address) {
  const match = ADDRESS_PATTERN.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '地址应为 article=<slug>、filing=<slug> 或 game=<slug>');
  return { type: match[1], slug: match[2] };
}

export async function resolve(address, _options, ctx) {
  const { type, slug } = parseAddress(address);
  const source = type === 'game' ? 'gil_get_entity' : 'gil_get_document';
  const result = await ctx.mcp.call(source, { slug });
  return { type, data: decodePayload(result) };
}
