const ADAPTER = 'yt-to-text-youtube-transcript-ce0a176e';

function fail(message, code) {
  throw Object.assign(new Error(message), { code });
}

function asUpstreamError(err) {
  const message = String(err?.message ?? err ?? '');
  if (/401|invalid_api_token|unauthorized|api[\s_-]*token|bearer/i.test(message)) {
    return Object.assign(
      new Error('YT to Text 需要有效 API 令牌（Authorization: Bearer ytt_live_...）'),
      { code: 'OBJECT_AUTH_REQUIRED' }
    );
  }
  return err instanceof Error ? err : new Error(message || '上游调用失败');
}

function resultError(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const message = content
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join(' ').trim() || 'YT to Text 调用失败';
  if (/NO_CAPTIONS/i.test(message)) {
    return Object.assign(new Error('该视频没有可用字幕'), { code: 'OBJECT_NOT_FOUND' });
  }
  if (/not[_ ]?found|404/i.test(message)) {
    return Object.assign(new Error(`上游未找到对象：${message.slice(0, 200)}`), { code: 'OBJECT_NOT_FOUND' });
  }
  return asUpstreamError(new Error(message));
}

function parsePayload(result) {
  if (result?.structuredContent != null) return result.structuredContent;
  const content = Array.isArray(result?.content) ? result.content : [];
  const textPart = content.find((part) => typeof part?.text === 'string');
  if (!textPart) fail('上游未返回可解析内容', 'OBJECT_INVALID_RESPONSE');
  try {
    return JSON.parse(textPart.text);
  } catch {
    return textPart.text;
  }
}

async function callSource(ctx, source, args) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (err) {
    throw asUpstreamError(err);
  }
  if (result?.isError) throw resultError(result);
  return parsePayload(result);
}

function normalizeVideo(value) {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(raw)) {
    return { id: raw, url: `https://www.youtube.com/watch?v=${raw}` };
  }
  const patterns = [
    /^https?:\/\/(?:www\.|m\.)?youtube\.com\/watch\?(?:[^#]*&)?v=([A-Za-z0-9_-]{11})(?:[&#]|$)/,
    /^https?:\/\/(?:www\.|m\.)?youtube\.com\/shorts\/([A-Za-z0-9_-]{11})(?:[/?#]|$)/,
    /^https?:\/\/youtu\.be\/([A-Za-z0-9_-]{11})(?:[/?#]|$)/
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(raw);
    if (match) {
      return { id: match[1], url: `https://www.youtube.com/watch?v=${match[1]}` };
    }
  }
  return null;
}

function transcriptData(videoId, payload) {
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    return { ...payload, videoId };
  }
  if (typeof payload === 'string') return { videoId, text: payload };
  return { videoId, content: payload };
}

async function resolveTranscript(match, ctx) {
  const video = normalizeVideo(match[1]);
  if (!video) fail('无法识别的 YouTube 视频地址或 ID', 'OBJECT_INVALID_REF');
  const payload = await callSource(ctx, 'yttotext_get_transcript', {
    url: video.url,
    maxChars: 60000
  });
  return { type: 'transcript', data: transcriptData(video.id, payload) };
}

function normalizeListing(value) {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (/^@[A-Za-z0-9._-]+$/.test(raw)) return raw;
  const urlPattern = /^https?:\/\/(?:www\.|m\.)?youtube\.com\/(?:playlist\?|channel\/|@|c\/|user\/)\S+$/;
  if (urlPattern.test(raw)) return raw;
  return null;
}

function extractRows(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === 'object') {
    for (const key of ['videos', 'items', 'results']) {
      if (Array.isArray(payload[key])) return payload[key];
    }
  }
  fail('上游未返回视频列表', 'OBJECT_INVALID_RESPONSE');
}

function rowToRef(row) {
  if (!row || typeof row !== 'object') return null;
  const candidates = [row.videoId, row.video_id, row.url, row.videoUrl, row.link, row.id];
  let video = null;
  for (const candidate of candidates) {
    video = normalizeVideo(candidate);
    if (video) break;
  }
  if (!video) return null;
  const title = String(row.title ?? row.name ?? row.text ?? video.id)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
  return {
    ref: `${ADAPTER}@transcript=${video.id}`,
    text: title || video.id
  };
}

async function resolveListing(match, ctx) {
  const source = normalizeListing(match[1]);
  if (!source) fail('无法识别的播放列表、频道或 @handle', 'OBJECT_INVALID_REF');
  const payload = await callSource(ctx, 'yttotext_list_playlist_videos', { url: source });
  const rows = extractRows(payload);
  const items = rows.map(rowToRef).filter(Boolean);
  if (rows.length > 0 && items.length === 0) {
    fail('上游视频列表缺少可识别的视频 ID 或 URL', 'OBJECT_INVALID_RESPONSE');
  }
  return { type: 'listing', data: { source, items } };
}

export async function resolve(address, { signal, version }, ctx) {
  const transcript = /^transcript=(.+)$/.exec(address);
  if (transcript) return resolveTranscript(transcript, ctx);
  const listing = /^listing=(.+)$/.exec(address);
  if (listing) return resolveListing(listing, ctx);
  fail('未知地址，仅支持 transcript=... 与 listing=...', 'OBJECT_INVALID_REF');
}
