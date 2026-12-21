const REF_PATTERN = /^(article|image|video)=([A-Za-z0-9][A-Za-z0-9._-]*)$/;
const AUTH_PATTERN = /(login|logad|sess[aã]o|session|token|autentic|unauthori[sz]ed|\b401\b|\b403\b)/i;
const NOT_FOUND_PATTERN = /(n[aã]o encontrad|not found|inexistente|no such|missing)/i;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function classify(message, fallbackCode = 'OBJECT_UPSTREAM_ERROR') {
  if (AUTH_PATTERN.test(message)) return fail('OBJECT_AUTH_REQUIRED', message);
  if (NOT_FOUND_PATTERN.test(message)) return fail('OBJECT_NOT_FOUND', message);
  return fail(fallbackCode, message);
}

function resultText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  for (const part of content) {
    if (part && part.type === 'text' && typeof part.text === 'string') return part.text;
  }
  return '';
}

function throwUpstreamFailure(result, label) {
  const message = resultText(result).trim() || `${label} 上游返回错误`;
  throw classify(message);
}

function decodeResult(result, label) {
  if (result?.isError) throwUpstreamFailure(result, label);
  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object') return structured;
  const text = resultText(result).trim();
  if (!text) throw fail('OBJECT_UPSTREAM_INVALID', `${label} 上游未返回内容`);
  try {
    return JSON.parse(text);
  } catch {
    throw fail('OBJECT_UPSTREAM_INVALID', `${label} 上游返回了非 JSON 内容`);
  }
}

async function callJson(tool, args, ctx, label) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (err) {
    throw fail('OBJECT_UPSTREAM_UNAVAILABLE', `${label} 上游调用失败：${err?.message ?? err}`);
  }
  return decodeResult(result, label);
}

function rejectEnvelope(data, label) {
  if (!data || typeof data !== 'object') {
    throw fail('OBJECT_UPSTREAM_INVALID', `${label} 上游返回了空对象`);
  }
  if (data.found === false) {
    throw fail('OBJECT_NOT_FOUND', `${label} 不存在或当前会话不可见`);
  }
  if (data.ok === false) {
    const message = String(data.error ?? data.erro ?? `${label} 上游返回 ok:false`);
    throw classify(message);
  }
}

async function readArticle(slug, ctx) {
  const payload = await callJson('sapiens_article', { action: 'get', slug }, ctx, 'article');
  rejectEnvelope(payload, 'article');
  if (payload.found === true) {
    if (!payload.article || typeof payload.article !== 'object') {
      throw fail('OBJECT_UPSTREAM_INVALID', 'article 上游响应缺少 article 对象');
    }
    return { type: 'article', data: payload.article };
  }
  return { type: 'article', data: payload };
}

async function readMedia(type, imageId, ctx) {
  const args = { action: 'get', imageId, includeBase64: false };
  const payload = await callJson('sapiens_gallery', args, ctx, type);
  rejectEnvelope(payload, type);
  return { type, data: payload };
}

export async function resolve(address, _options, ctx) {
  const match = REF_PATTERN.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', `无法解析的对象地址：${address}`);
  const [, type, id] = match;
  if (type === 'article') return readArticle(id, ctx);
  return readMedia(type, id, ctx);
}
