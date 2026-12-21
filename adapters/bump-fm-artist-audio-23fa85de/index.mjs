const TOOL_NAME = 'bump_lufs_loudness_meter';
const REF_PREFIX = 'audio=';
const AUTH_MESSAGE = '读取需要 Bump.fm Artist Account 授权，请检查网关环境变量 BUMP_MCP_AUTHORIZATION。';

function codedError(code, message, cause) {
  const error = Object.assign(new Error(message), { code });
  if (cause !== undefined) error.cause = cause;
  return error;
}

function errorText(value) {
  if (typeof value === 'string') return value;
  if (value && typeof value.message === 'string') return value.message;
  return '';
}

function clip(text, limit = 400) {
  return String(text).replace(/\s+/g, ' ').trim().slice(0, limit);
}

function hasAuthHint(text) {
  return /(?:unauthori[sz]ed|forbidden|authorization|authenticat|bearer|oauth|access[ _-]?token|invalid[ _-]?token|401|403)/i.test(text);
}

function parseAudioRef(address) {
  if (typeof address !== 'string' || !address.startsWith(REF_PREFIX)) {
    throw codedError('OBJECT_INVALID_REF', '未知音频地址，应使用 audio=<编码后的 https 音频 URL>');
  }

  let decoded;
  try {
    decoded = decodeURIComponent(address.slice(REF_PREFIX.length));
  } catch (error) {
    throw codedError('OBJECT_INVALID_REF', '音频 URL 的编码无效', error);
  }

  let url;
  try {
    url = new URL(decoded);
  } catch (error) {
    throw codedError('OBJECT_INVALID_REF', '音频 URL 格式无效', error);
  }

  if (url.protocol !== 'https:' || !url.hostname) {
    throw codedError('OBJECT_INVALID_REF', '音频地址仅支持完整的 https URL');
  }
  if (url.username || url.password) {
    throw codedError('OBJECT_INVALID_REF', '音频 URL 不得内嵌用户名或密码');
  }
  return url.href;
}

function contentText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function asObject(value) {
  if (Array.isArray(value)) return { items: value };
  if (value && typeof value === 'object') return value;
  return { value };
}

function normalizePayload(result) {
  const structured = result.structuredContent;
  if (structured !== undefined && structured !== null) return asObject(structured);

  const text = contentText(result);
  if (!text.trim()) {
    throw codedError('OBJECT_RESPONSE_INVALID', '上游未返回 structuredContent 或文本内容');
  }

  try {
    return asObject(JSON.parse(text));
  } catch {
    return { text };
  }
}

function parseEnvelope(result) {
  if (!result || typeof result !== 'object') {
    throw codedError('OBJECT_RESPONSE_INVALID', '上游未返回有效的 MCP 调用结果');
  }

  if (result.isError) {
    const detail = clip(contentText(result) || '上游未提供错误说明');
    if (hasAuthHint(detail)) {
      throw codedError('OBJECT_AUTH_REQUIRED', `${AUTH_MESSAGE}上游说明：${detail}`);
    }
    throw codedError('OBJECT_CALL_FAILED', `上游工具返回错误：${detail}`);
  }

  return normalizePayload(result);
}

async function callLoudness(audioUrl, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(TOOL_NAME, { audioUrl });
  } catch (error) {
    const detail = clip(errorText(error) || '未知错误');
    if (hasAuthHint(detail)) {
      throw codedError('OBJECT_AUTH_REQUIRED', `${AUTH_MESSAGE}上游说明：${detail}`, error);
    }
    throw codedError('OBJECT_CALL_FAILED', `上游调用失败：${detail}`, error);
  }
  return parseEnvelope(result);
}

export async function resolve(address, _options, ctx) {
  const audioUrl = parseAudioRef(address);
  const data = await callLoudness(audioUrl, ctx);
  return { type: 'audio', data };
}
