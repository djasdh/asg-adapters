const ADAPTER = 'youtube-data-ba2c8882';
const WATCH = 'https://www.youtube.com/watch?v=';
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const CHANNEL = /^(?:@[A-Za-z0-9._-]+|UC[A-Za-z0-9_-]{22})$/;

const SOURCES = {
  transcript: 'youtube_data_transcripts',
  comment: 'youtube_data_comments',
  channel: 'youtube_data_channel_videos',
  video: 'youtube_data_video_details',
  search: 'youtube_data_search_videos',
};

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function notFound(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_NOT_FOUND' });
}

function responseError(response) {
  const item = response?.content?.find?.((entry) => entry?.type === 'text');
  const text = typeof item?.text === 'string' ? item.text.trim() : '';
  return text ? text.slice(0, 300) : '上游工具返回错误';
}

function decode(response) {
  if (response?.structuredContent !== undefined && response?.structuredContent !== null) {
    return response.structuredContent;
  }
  const item = response?.content?.find?.((entry) => entry?.type === 'text');
  const text = typeof item?.text === 'string' ? item.text : '';
  if (!text.trim()) {
    throw Object.assign(new Error('上游返回为空'), { code: 'UPSTREAM_ERROR' });
  }
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function readUpstream(ctx, source, args) {
  const response = await ctx.mcp.call(source, args);
  if (response?.isError) {
    throw Object.assign(new Error(responseError(response)), { code: 'UPSTREAM_ERROR' });
  }
  return decode(response);
}

function rowsOf(payload, keys = ['items', 'results', 'videos', 'comments', 'transcripts', 'datasetItems', 'data']) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  for (const key of keys) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  return [];
}

function idFromUrl(value) {
  const text = typeof value === 'string' ? value : '';
  const match = /[?&]v=([A-Za-z0-9_-]{11})/.exec(text)
    || /youtu\.be\/([A-Za-z0-9_-]{11})/.exec(text)
    || /\/shorts\/([A-Za-z0-9_-]{11})/.exec(text);
  if (match) return match[1];
  return VIDEO_ID.test(text) ? text : null;
}

function rowVideoId(row) {
  if (!row || typeof row !== 'object') return null;
  const direct = [row.videoId, row.video_id, row.id, row.video?.id]
    .find((value) => typeof value === 'string' && VIDEO_ID.test(value));
  if (direct) return direct;
  const url = [row.url, row.videoUrl, row.video_url, row.link, row.watchUrl]
    .find((value) => typeof value === 'string');
  return url ? idFromUrl(url) : null;
}

function firstText(...values) {
  const found = values.find((value) => typeof value === 'string' && value.trim());
  return found ? found.trim() : '';
}

function metricText(...values) {
  const found = values.find((value) => (typeof value === 'number' && Number.isFinite(value))
    || (typeof value === 'string' && value.trim()));
  return found === undefined ? '' : `${found} 次观看`;
}

function oneLine(parts) {
  return parts
    .filter((part) => typeof part === 'string' && part.trim())
    .join(' · ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeVideo(id, row) {
  const base = row && typeof row === 'object' && !Array.isArray(row) ? row : {};
  return { ...base, videoId: id, url: WATCH + id };
}

function videoLink(id) {
  return { ref: `${ADAPTER}@video=${id}`, text: `视频 ${id}` };
}

async function resolveVideo(id, ctx) {
  const payload = await readUpstream(ctx, SOURCES.video, { videoUrls: [WATCH + id] });
  const rows = rowsOf(payload, ['items', 'results', 'videos', 'data']);
  const row = rows.find((entry) => entry && typeof entry === 'object');
  if (!row) throw notFound('没有找到该视频的详情');
  return { type: 'video', data: normalizeVideo(id, row) };
}

async function resolveTranscript(id, ctx) {
  const payload = await readUpstream(ctx, SOURCES.transcript, { videoUrls: [WATCH + id] });
  if (typeof payload === 'string' && payload.trim()) {
    const data = normalizeVideo(id, { transcript: payload });
    return {
      type: 'transcript',
      data,
      links: { video: videoLink(id) },
    };
  }
  const rows = rowsOf(payload, ['items', 'results', 'transcripts', 'videos', 'data']);
  const row = rows.find((entry) => entry && typeof entry === 'object'
    && (typeof entry.transcript === 'string' || Array.isArray(entry.transcript) || Array.isArray(entry.segments)));
  if (!row) throw notFound('该视频没有可用字幕或转录');
  const data = normalizeVideo(id, row);
  if (typeof data.transcript !== 'string' && !Array.isArray(data.transcript)) data.transcript = '';
  return {
    type: 'transcript',
    data,
    links: { video: videoLink(id) },
  };
}

async function resolveComments(id, ctx) {
  const payload = await readUpstream(ctx, SOURCES.comment, { videoUrls: [WATCH + id] });
  const comments = rowsOf(payload, ['items', 'results', 'comments', 'data']);
  if (!comments.length) throw notFound('该视频没有返回可用评论');
  const data = { videoId: id, url: WATCH + id, count: comments.length, comments };
  return {
    type: 'comment',
    data,
    links: { video: videoLink(id) },
  };
}

function channelUrl(channel) {
  return channel.startsWith('@')
    ? `https://www.youtube.com/${channel}`
    : `https://www.youtube.com/channel/${channel}`;
}

function channelItemText(row, id) {
  const title = firstText(row?.title, row?.name, row?.videoTitle);
  const channel = firstText(row?.channel, row?.channelName, row?.channelTitle, row?.author);
  return oneLine([title || `视频 ${id}`, channel, metricText(row?.views, row?.viewCount)]);
}

async function resolveChannel(channel, ctx) {
  const url = channelUrl(channel);
  const payload = await readUpstream(ctx, SOURCES.channel, { channelUrls: [url] });
  const rows = rowsOf(payload, ['items', 'results', 'videos', 'data']);
  const seen = new Set();
  const items = [];
  for (const row of rows) {
    const id = rowVideoId(row);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    items.push({ ref: `${ADAPTER}@video=${id}`, text: channelItemText(row, id) });
  }
  if (!items.length) throw notFound('该频道没有返回可用公开视频');
  return {
    type: 'channel',
    data: { channel, channelUrl: url, items },
  };
}

export async function resolve(address, options, ctx) {
  if (typeof address !== 'string') throw invalidRef('地址必须是字符串');
  const index = address.indexOf('=');
  if (index < 1) throw invalidRef('地址格式不正确');
  const type = address.slice(0, index);
  const value = address.slice(index + 1);

  if (type === 'channel') {
    if (!CHANNEL.test(value)) throw invalidRef('频道地址必须是 @handle 或 UC 开头的频道 ID');
    return resolveChannel(value, ctx);
  }

  if (!VIDEO_ID.test(value)) throw invalidRef('视频、字幕或评论地址必须使用 11 位视频 ID');
  if (type === 'video') return resolveVideo(value, ctx);
  if (type === 'transcript') return resolveTranscript(value, ctx);
  if (type === 'comment') return resolveComments(value, ctx);
  throw invalidRef('未知的对象类型');
}

function searchText(row, id) {
  const title = firstText(row?.title, row?.name, row?.videoTitle);
  const channel = firstText(row?.channel, row?.channelName, row?.channelTitle, row?.author);
  return oneLine([
    title || `视频 ${id}`,
    channel,
    metricText(row?.views, row?.viewCount),
    firstText(row?.publishDate, row?.publishedAt, row?.uploadDate),
    firstText(row?.duration, row?.durationText, row?.length),
    WATCH + id,
  ]);
}

function resultLimit(options) {
  const requested = Number(options?.recallLimit);
  if (!Number.isFinite(requested) || requested < 1) return 10;
  return Math.min(Math.floor(requested), 50);
}

export const engine = {
  id: 'gateway.search:youtube-data-ba2c8882',
  group: 'gateway.search',
  name: 'youtube-data-ba2c8882',
  displayName: 'YouTube 视频搜索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['home espresso machine reviews', 'Fireship latest videos'],
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const text = String(query ?? '').trim();
        if (!text) {
          return { ok: false, latencyMs: Date.now() - started, error: { kind: 'invalid', message: '查询不能为空' } };
        }
        const payload = await readUpstream(ctx, SOURCES.search, { searchQueries: [text] });
        const rows = rowsOf(payload, ['items', 'results', 'videos', 'data']);
        const limit = resultLimit(options);
        const seen = new Set();
        const results = [];
        for (const row of rows) {
          if (results.length >= limit) break;
          const id = rowVideoId(row);
          if (!id || seen.has(id)) continue;
          seen.add(id);
          results.push({ ref: `${ADAPTER}@video=${id}`, text: searchText(row, id) });
        }
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || '搜索失败' },
        };
      }
    },
  },
};
