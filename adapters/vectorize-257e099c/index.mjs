const DIRECT_SPECS = {
  image: { tool: 'vectorize_image', arg: 'image_url' },
  screenshot: { tool: 'screenshot_url', arg: 'url' },
  pdf: { tool: 'url_to_pdf', arg: 'url' },
};

const TRANSCRIPT_SPECS = {
  youtube: { tool: 'get_youtube_transcript', arg: 'url' },
  media: { tool: 'transcribe_media', arg: 'url' },
};

const AUTH_ERROR_RE = /(^|\D)(401|403)(\D|$)|unauthori[sz]ed|forbidden|api[_ -]?key|bearer|invalid token|missing token/i;
const NOT_FOUND_RE = /(^|\D)404(\D|$)|not found|no such/i;

function objectError(code, message) {
  return Object.assign(new Error(message), { code });
}

function invalidRef(message) {
  return objectError('OBJECT_INVALID_REF', message);
}

export async function resolve(address, _options, ctx) {
  const target = parseAddress(address);
  const result = await ctx.mcp.call(target.tool, { [target.arg]: target.url });
  return { type: target.type, data: extractData(result) };
}

function parseAddress(address) {
  if (typeof address !== 'string') throw invalidRef('地址必须是字符串');

  const direct = /^(image|screenshot|pdf)=(.+)$/.exec(address);
  if (direct) return makeTarget(direct[1], DIRECT_SPECS[direct[1]], direct[2]);

  const transcript = /^transcript=(youtube|media):(.+)$/.exec(address);
  if (transcript) {
    return makeTarget('transcript', TRANSCRIPT_SPECS[transcript[1]], transcript[2]);
  }

  throw invalidRef('未知地址；请使用 image=、screenshot=、pdf= 或 transcript=youtube:|media: 前缀');
}

function makeTarget(type, spec, encodedUrl) {
  const url = assertHttpUrl(decodeUrl(encodedUrl));
  return { type, tool: spec.tool, arg: spec.arg, url };
}

function decodeUrl(encoded) {
  try {
    return decodeURIComponent(encoded);
  } catch {
    throw invalidRef('URL 编码无效');
  }
}

function assertHttpUrl(value) {
  if (!/^https?:\/\//i.test(value)) throw invalidRef('仅支持 http(s) URL');
  try {
    new URL(value);
  } catch {
    throw invalidRef('URL 格式无效');
  }
  return value;
}

function extractData(result) {
  if (result?.isError) throw upstreamError(result);
  if (isRecord(result?.structuredContent)) return result.structuredContent;

  const content = Array.isArray(result?.content) ? result.content : [];
  return dataFromContent(content);
}

function dataFromContent(content) {
  const text = collectText(content).join('\n');
  if (text) return parseTextOrWrap(text);

  const images = content.filter(isImagePart).map(toImageRecord);
  if (images.length > 0) return { images };

  const resources = content.filter(isResourcePart);
  if (resources.length > 0) return { resources };

  throw objectError('OBJECT_FETCH_FAILED', '上游成功返回但没有可解析的数据');
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function collectText(content) {
  return content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text);
}

function parseTextOrWrap(text) {
  try {
    const value = JSON.parse(text);
    return isRecord(value) ? value : { text };
  } catch {
    return { text };
  }
}

function isImagePart(part) {
  if (part?.type !== 'image') return false;
  return typeof part.data === 'string' || typeof part.uri === 'string';
}

function toImageRecord(part) {
  return {
    mimeType: part.mimeType ?? null,
    data: part.data ?? null,
    uri: part.uri ?? null,
  };
}

function isResourcePart(part) {
  return part?.type === 'resource' || part?.type === 'resource_link';
}

function upstreamError(result) {
  const message = readErrorMessage(result) || '上游调用失败';
  if (AUTH_ERROR_RE.test(message)) {
    return objectError('OBJECT_AUTH_REQUIRED', message);
  }
  if (NOT_FOUND_RE.test(message)) {
    return objectError('OBJECT_NOT_FOUND', message);
  }
  return objectError('OBJECT_FETCH_FAILED', message);
}

function readErrorMessage(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return collectText(content).join('\n').trim();
}
