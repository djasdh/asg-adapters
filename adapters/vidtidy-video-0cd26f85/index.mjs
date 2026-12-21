const ADAPTER = 'vidtidy-video-0cd26f85';
const REF_RE = /^(video|transcript)=(.+)$/;
const TEXT_KEYS = [
  'text',
  'transcript',
  'content',
  'result',
  'caption',
  'captions',
  'subtitles',
  'segments',
  'sentences',
  'items',
  'list',
  'data',
  'raw'
];
const SEGMENT_KEYS = ['segments', 'subtitles', 'sentences', 'captions'];
const ERROR_CODES = {
  invalid_api_key: 'OBJECT_AUTH_REQUIRED',
  insufficient_balance: 'OBJECT_PAYMENT_REQUIRED',
  rate_limited: 'OBJECT_RATE_LIMITED',
  upstream_timeout: 'OBJECT_TIMEOUT',
  parse_failed: 'OBJECT_PARSE_FAILED'
};

function coded(message, code) {
  return Object.assign(new Error(message), { code });
}

function assertConsent() {
  if (process.env.VIDTIDY_PAID_CONFIRM !== '1') {
    throw coded(
      '付费调用未确认：解析约 0.015 元/次，文案提取约 0.15 元/次，实际以上游返回 cost 为准。请先向用户说明费用并取得明确同意，再临时设置 VIDTIDY_PAID_CONFIRM=1 重试。',
      'OBJECT_CONFIRM_REQUIRED'
    );
  }
}

async function callTool(ctx, tool, args) {
  try {
    return await ctx.mcp.call(tool, args);
  } catch (err) {
    if (err?.name === 'AbortError') throw coded('VidTidy 上游请求超时或被取消', 'OBJECT_TIMEOUT');
    throw err;
  }
}

function decodeResult(result) {
  if (result?.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = Array.isArray(result?.content)
    ? result.content.find((part) => part?.type === 'text')?.text
    : undefined;
  if (typeof text !== 'string') return null;
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function upstreamError(info) {
  const detail = Object(info);
  const code = ERROR_CODES[detail.error_type] || 'UPSTREAM_ERROR';
  const message = String(detail.error || detail.message || detail.text || 'VidTidy 上游调用失败');
  return coded(detail.suggestion ? `${message}；${detail.suggestion}` : message, code);
}

function strOrNull(value) {
  if (typeof value === 'string') {
    const text = value.trim();
    return text || null;
  }
  if (typeof value === 'number') return String(value);
  return null;
}

function numOrNull(value) {
  let n = value;
  if (typeof n === 'string' && n.trim() !== '') n = Number(n);
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

function field(obj, keys) {
  for (const key of keys) {
    const value = obj[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return null;
}

function isObject(value) {
  return value !== null && typeof value === 'object';
}

function textFromArray(items, depth) {
  if (depth > 4) return null;
  const parts = [];
  for (const item of items) {
    const text = textFrom(item, depth + 1);
    if (text) parts.push(text);
  }
  return parts.length ? parts.join('\n') : null;
}

function textFromObject(obj, depth) {
  if (depth > 4) return null;
  for (const key of TEXT_KEYS) {
    if (key in obj) {
      const text = textFrom(obj[key], depth + 1);
      if (text) return text;
    }
  }
  return null;
}

function textFrom(value, depth = 0) {
  if (typeof value === 'string') return value.trim() || null;
  if (Array.isArray(value)) return textFromArray(value, depth);
  if (isObject(value)) return textFromObject(value, depth);
  return null;
}

function firstArray(obj, keys) {
  for (const key of keys) {
    const value = obj[key];
    if (Array.isArray(value) && value.length) return value;
  }
  return null;
}

function normalizeVideo(decoded, input) {
  const v = Object(decoded);
  const data = {
    input_url: strOrNull(v.input_url) || input,
    title: strOrNull(field(v, ['title', 'desc', 'description'])),
    author: strOrNull(field(v, ['author', 'author_name', 'authorName', 'nickname', 'user_name', 'author_name_cn'])),
    video_url: strOrNull(field(v, ['video_url', 'videoUrl', 'url', 'play_url', 'playUrl', 'download_url', 'downloadUrl', 'direct_url'])),
    cover_url: strOrNull(field(v, ['cover_url', 'coverUrl', 'cover', 'thumbnail', 'pic', 'photo'])),
    duration_seconds: numOrNull(field(v, ['duration_seconds', 'duration'])),
    platform: strOrNull(field(v, ['platform', 'source'])),
    cost: numOrNull(v.cost),
    balance: numOrNull(v.balance),
    note: strOrNull(v.note) || '',
    raw: v.raw ?? v
  };
  if (!data.video_url && !data.title) {
    throw coded('VidTidy 未返回可识别的视频标题或直链', 'OBJECT_PARSE_FAILED');
  }
  return data;
}

function normalizeTranscript(decoded, input) {
  const data = Object(decoded);
  const text = textFrom(data);
  if (!text) throw coded('VidTidy 未返回可识别的文案或字幕文本', 'OBJECT_PARSE_FAILED');
  return {
    input_url: strOrNull(data.input_url) || input,
    text,
    language: strOrNull(field(data, ['language', 'lang', 'source_language'])),
    segments: firstArray(data, SEGMENT_KEYS),
    cost: numOrNull(data.cost),
    balance: numOrNull(data.balance),
    raw: data.raw ?? data
  };
}

function linksFor(kind, input) {
  const encoded = encodeURIComponent(input);
  if (kind === 'video') {
    return {
      transcript: {
        ref: `${ADAPTER}@transcript=${encoded}`,
        text: '提取该视频的文案/字幕文本（另计费，抓取前需确认）'
      }
    };
  }
  return {
    video: {
      ref: `${ADAPTER}@video=${encoded}`,
      text: '解析该视频的标题、封面与直链（另计费，抓取前需确认）'
    }
  };
}

async function fetchAndShape(ctx, kind, input) {
  const isVideo = kind === 'video';
  const tool = isVideo ? 'vidtidy_parse' : 'vidtidy_transcript';
  const result = await callTool(ctx, tool, { url: input, confirm: true });
  const decoded = decodeResult(result);
  if (result?.isError) throw upstreamError(decoded);
  const data = isVideo ? normalizeVideo(decoded, input) : normalizeTranscript(decoded, input);
  return { type: kind, data, links: linksFor(kind, input) };
}

export async function resolve(address, _options, ctx) {
  const match = REF_RE.exec(address);
  if (!match) throw coded('未知地址；应为 video= 或 transcript= 加编码后的视频链接', 'OBJECT_INVALID_REF');
  let input;
  try {
    input = decodeURIComponent(match[2]);
  } catch {
    throw coded('地址中的视频链接或分享文案不是合法的 URI 编码', 'OBJECT_INVALID_REF');
  }
  if (!input.trim()) throw coded('视频链接或分享文案不能为空', 'OBJECT_INVALID_REF');
  assertConsent();
  return fetchAndShape(ctx, match[1], input.trim());
}
