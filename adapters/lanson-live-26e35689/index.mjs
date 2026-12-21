const MEDIA_TOOLS = {
  audio: 'lanson_live_transcribe_audio',
  video: 'lanson_live_transcribe_video'
};

function objectError(message, code) {
  return Object.assign(new Error(message), code ? { code } : {});
}

function parsePayload(result) {
  if (!result || result.isError) {
    const detail = result?.content?.[0]?.text ?? '上游返回错误';
    const lower = String(detail).toLowerCase();
    if (/auth|unauthorized|forbidden|401|403/.test(lower)) {
      throw objectError('需要完成 Lanson Live 授权', 'OBJECT_AUTH_REQUIRED');
    }
    if (/not found|404|no transcript/.test(lower)) {
      throw objectError('未找到对应对象', 'OBJECT_NOT_FOUND');
    }
    throw objectError(`上游读取失败: ${detail}`);
  }
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    if (Object.keys(result.structuredContent).length === 0) {
      throw objectError('上游返回空数据', 'OBJECT_NOT_FOUND');
    }
    return result.structuredContent;
  }
  const text = result.content?.find?.((item) => item.type === 'text')?.text;
  if (typeof text !== 'string' || !text.trim()) {
    throw objectError('上游未返回可用数据', 'OBJECT_NOT_FOUND');
  }
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object') return parsed;
  } catch {
    return { text: text.trim() };
  }
  return { text: text.trim() };
}

function decodeValue(address, type) {
  const raw = address.slice(type.length + 1);
  if (!raw) throw objectError(`地址缺少 ${type} 值`, 'OBJECT_INVALID_REF');
  try {
    return decodeURIComponent(raw);
  } catch {
    throw objectError('地址编码无效', 'OBJECT_INVALID_REF');
  }
}

function assertHttpUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw objectError('媒体地址不是有效的 URL', 'OBJECT_INVALID_REF');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw objectError('媒体地址仅支持 http/https', 'OBJECT_INVALID_REF');
  }
  return url.href;
}

function assertTranscriptId(value) {
  if (!/^[A-Za-z0-9._:-]{1,256}$/.test(value)) {
    throw objectError('transcript ID 格式无效', 'OBJECT_INVALID_REF');
  }
  return value;
}

export async function resolve(address, options, ctx) {
  const match = /^(audio|video|transcript)=(.+)$/.exec(String(address));
  if (!match) throw objectError('未知地址', 'OBJECT_INVALID_REF');
  const type = match[1];
  const value = decodeValue(address, type);

  if (type === 'transcript') {
    const id = assertTranscriptId(value);
    const result = await ctx.mcp.call('lanson_live_get_transcript', { id });
    return { type, data: parsePayload(result) };
  }

  const url = assertHttpUrl(value);
  const result = await ctx.mcp.call(MEDIA_TOOLS[type], { url });
  return { type, data: parsePayload(result) };
}
