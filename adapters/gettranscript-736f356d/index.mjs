const TOOL = 'gettranscript_736f356d_get_transcript';
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const AUTH_ERROR = /api[_ -]?key|unauthori[sz]ed|forbidden|invalid key|missing key|401|403/i;
const MISSING_ERROR = /no captions|not found|private|unavailable|does not exist|404/i;

function makeError(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function contentText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((item) => item?.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n');
}

function extractText(result) {
  const structured = result?.structuredContent;
  if (typeof structured === 'string') return structured;
  if (structured && typeof structured === 'object') {
    for (const key of ['transcript', 'text', 'content']) {
      if (typeof structured[key] === 'string') return structured[key];
    }
    return JSON.stringify(structured);
  }
  return contentText(result) || null;
}

function mapUpstreamError(result) {
  const raw = extractText(result) || '未知上游错误';
  if (AUTH_ERROR.test(raw)) {
    return makeError(`GetTranscript 需要有效的 API Key：${raw}`, 'OBJECT_AUTH_REQUIRED');
  }
  if (MISSING_ERROR.test(raw)) {
    return makeError(`无法获取该视频字幕：${raw}`, 'OBJECT_NOT_FOUND');
  }
  return makeError(`GetTranscript 读取失败：${raw}`);
}

export async function resolve(address, _options, ctx) {
  const match = /^transcript=(.+)$/.exec(address);
  if (!match || !VIDEO_ID.test(match[1])) {
    throw makeError('地址无效，应为 transcript=<11 位 YouTube 视频 ID>', 'OBJECT_INVALID_REF');
  }
  const videoId = match[1];
  let result;
  try {
    result = await ctx.mcp.call(TOOL, {
      video: videoId,
      format: 'txt',
      timestamps: false
    });
  } catch (error) {
    if (error?.code) throw error;
    throw makeError(`调用 GetTranscript 失败：${error?.message || error}`);
  }
  if (result?.isError) throw mapUpstreamError(result);
  const text = extractText(result);
  if (text === null) throw makeError('GetTranscript 未返回字幕内容');
  return {
    type: 'transcript',
    data: {
      videoId,
      format: 'txt',
      text
    }
  };
}
