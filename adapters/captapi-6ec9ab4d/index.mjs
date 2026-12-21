const PROFILE_REF = /^profile=instagram:@?([A-Za-z0-9._]{1,30})$/;
const TRANSCRIPT_REF = /^transcript=youtube:([A-Za-z0-9_-]{11})$/;
const COMMENT_REF = /^comment=tiktok:(https:\/\/www\.tiktok\.com\/@[A-Za-z0-9._]+\/video\/\d+)$/;

const AUTH_PATTERN = /(api[_ ]?key|unauthori[sz]ed|401|forbidden|403|not set)/i;
const QUOTA_PATTERN = /(402|insufficient_credits|out of credits|credits? (?:left|remaining)|rate limit|429)/i;

function failure(message, code) {
  return Object.assign(new Error(message), { code });
}

function resultText(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  const block = blocks.find((item) => item?.type === 'text' && typeof item.text === 'string');
  return block ? block.text : '';
}

function mapUpstreamError(message) {
  const text = String(message || '上游调用失败').replace(/\s+/g, ' ').slice(0, 240);
  if (QUOTA_PATTERN.test(text)) {
    return failure(`Captapi 额度不足或已限流：${text}`, 'OBJECT_UNAVAILABLE');
  }
  if (AUTH_PATTERN.test(text)) {
    return failure(`Captapi 需要有效凭据：${text}`, 'OBJECT_AUTH_REQUIRED');
  }
  return failure(`Captapi 调用失败：${text}`, 'OBJECT_UNAVAILABLE');
}

function decodeResult(result) {
  if (result?.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = resultText(result);
  if (!text) throw failure('上游返回为空', 'OBJECT_UNAVAILABLE');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function asObject(data) {
  if (data !== null && typeof data === 'object') return data;
  if (typeof data === 'string') return { text: data };
  throw failure('上游返回的数据不是对象', 'OBJECT_UNAVAILABLE');
}

async function callTool(tool, args, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (err) {
    throw mapUpstreamError(err?.message ?? String(err));
  }
  if (!result || result.isError) {
    throw mapUpstreamError(resultText(result));
  }
  return asObject(decodeResult(result));
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') {
    throw failure('地址必须是字符串', 'OBJECT_INVALID_REF');
  }

  const profile = PROFILE_REF.exec(address);
  if (profile) {
    const url = `https://www.instagram.com/${profile[1]}/`;
    const data = await callTool('instagram_profile', { url }, ctx);
    return { type: 'profile', data };
  }

  const transcript = TRANSCRIPT_REF.exec(address);
  if (transcript) {
    const url = `https://www.youtube.com/watch?v=${transcript[1]}`;
    const data = await callTool('youtube_transcript', { url }, ctx);
    return { type: 'transcript', data };
  }

  const comment = COMMENT_REF.exec(address);
  if (comment) {
    const data = await callTool('tiktok_comments', { url: comment[1] }, ctx);
    return { type: 'comment', data };
  }

  throw failure('未知地址', 'OBJECT_INVALID_REF');
}
