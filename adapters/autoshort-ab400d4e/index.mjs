const VIDEO_REF = /^video=([A-Za-z0-9][A-Za-z0-9._~-]{0,199})$/;

function fail(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function resultText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .map((item) => (typeof item?.text === 'string' ? item.text : ''))
    .filter(Boolean)
    .join('\n');
}

function errorKind(message) {
  if (/401|403|unauthor|api key|missing_api_key|forbidden|invalid.*token/i.test(message)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/404|not found|does not exist|no such video/i.test(message)) {
    return 'OBJECT_NOT_FOUND';
  }
  return 'OBJECT_UPSTREAM_ERROR';
}

function readPayload(result) {
  if (result?.structuredContent != null) {
    return result.structuredContent;
  }
  const text = resultText(result).trim();
  if (!text) {
    throw fail('OBJECT_INVALID_RESPONSE', 'AutoShort 未返回视频数据');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw fail('OBJECT_INVALID_RESPONSE', 'AutoShort 返回的视频数据不是 JSON');
  }
}

async function fetchVideo(videoId, ctx) {
  let result;
  try {
    result = await ctx.mcp.call('autoshort_get_video', { videoId });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw fail(errorKind(message), `读取视频失败：${message}`);
  }
  if (result?.isError) {
    const message = resultText(result) || '上游返回错误';
    throw fail(errorKind(message), `读取视频失败：${message}`);
  }
  const data = readPayload(result);
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw fail('OBJECT_INVALID_RESPONSE', 'AutoShort 返回的视频不是对象');
  }
  return data;
}

export async function resolve(address, _context, ctx) {
  const match = VIDEO_REF.exec(typeof address === 'string' ? address : '');
  if (!match) {
    throw fail('OBJECT_INVALID_REF', '未知地址；应使用 video=<videoId>');
  }
  const data = await fetchVideo(match[1], ctx);
  return { type: 'video', data };
}
