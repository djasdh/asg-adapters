const ADAPTER_ID = 'youtube-transcripts-search-summaries-22348287';
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

const SOURCES = Object.freeze({
  searchVideos: 'yt_transcripts_search_videos',
  transcript: 'yt_transcripts_get_transcript',
  chapters: 'yt_transcripts_get_video_chapters',
  summary: 'yt_transcripts_summarize_transcript',
});

const TRANSCRIPT_ARGS = Object.freeze({
  format: 'text',
  include_timestamps: false,
  allow_auto_generated: true,
  fallback_to_any_language: true,
});

function codedError(code, message) {
  return Object.assign(new Error(message || '请求失败'), { code });
}

function cleanText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function textOf(value) {
  if (typeof value === 'string') return value;
  const content = Array.isArray(value?.content) ? value.content : [];
  for (const part of content) {
    if (part?.type === 'text' && typeof part.text === 'string') return part.text;
  }
  if (typeof value?.message === 'string') return value.message;
  return '';
}

function isAuthMessage(message) {
  return /unauthori[sz]ed|forbidden|401|403|authorization|credential|apify.{0,20}token|token.{0,20}(missing|invalid|required)/i.test(String(message || ''));
}

function resultData(result) {
  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object' && !Array.isArray(structured)) return structured;
  const text = textOf(result);
  if (!text) return null;
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function mapUpstreamCode(rawCode, message) {
  const code = String(rawCode || '').toUpperCase();
  if (code === 'INVALID_VIDEO_ID' || code === 'INVALID_INPUT') return 'OBJECT_INVALID_REF';
  if (['REQUEST_BLOCKED', 'UPSTREAM_ERROR', 'INTERNAL_ERROR', 'PO_TOKEN_REQUIRED', 'EMPTY_TRANSCRIPT', 'TRANSLATION_UNAVAILABLE'].includes(code)) {
    return 'OBJECT_UNAVAILABLE';
  }
  if (/AUTH|UNAUTHOR|FORBIDDEN|CREDENTIAL/.test(code) || isAuthMessage(message)) return 'OBJECT_AUTH_REQUIRED';
  return 'OBJECT_NOT_FOUND';
}

async function callUpstream(ctx, source, args) {
  let response;
  try {
    response = await ctx.mcp.call(source, args);
  } catch (error) {
    const message = textOf(error) || '上游请求失败';
    throw codedError(isAuthMessage(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UNAVAILABLE', message);
  }

  if (response?.isError) {
    const error = response.structuredContent && typeof response.structuredContent.error === 'object'
      ? response.structuredContent.error
      : {};
    const message = cleanText(error.message) || cleanText(textOf(response)) || '上游返回错误';
    throw codedError(mapUpstreamCode(error.code, message), message);
  }

  const data = resultData(response);
  if (!data) throw codedError('OBJECT_UNAVAILABLE', '上游返回了无法解析的响应');
  return data;
}

function readTranscript(ctx, videoId) {
  return callUpstream(ctx, SOURCES.transcript, { video: videoId, ...TRANSCRIPT_ARGS });
}

export async function resolve(address, _options, ctx) {
  const match = /^(video|transcript|chapters|summary)=([A-Za-z0-9_-]{11})$/.exec(String(address ?? ''));
  if (!match) throw codedError('OBJECT_INVALID_REF', '无效的对象地址');

  const [, type, videoId] = match;

  if (type === 'video') {
    const raw = await readTranscript(ctx, videoId);
    const data = raw.video && typeof raw.video === 'object' ? raw.video : raw;
    return {
      type: 'video',
      data,
      links: {
        transcript: { ref: `${ADAPTER_ID}@transcript=${videoId}`, text: '查看逐字稿' },
      },
    };
  }

  if (type === 'transcript') {
    const data = await readTranscript(ctx, videoId);
    return {
      type: 'transcript',
      data,
      links: {
        video: { ref: `${ADAPTER_ID}@video=${videoId}`, text: '查看视频信息' },
      },
    };
  }

  if (type === 'chapters') {
    const data = await callUpstream(ctx, SOURCES.chapters, { video: videoId });
    return { type: 'chapters', data };
  }

  const data = await callUpstream(ctx, SOURCES.summary, { video: videoId });
  return { type: 'summary', data };
}

function extractItems(data) {
  if (Array.isArray(data)) return data;
  for (const key of ['results', 'videos', 'items']) {
    if (Array.isArray(data?.[key])) return data[key];
  }
  return [];
}

function itemVideoId(item) {
  const raw = item?.id ?? item?.videoId;
  return typeof raw === 'string' && VIDEO_ID_RE.test(raw) ? raw : null;
}

function buildResultText(item, id) {
  const fields = [item?.title, item?.channel, item?.duration, item?.views, item?.url];
  const text = fields.map(cleanText).filter(Boolean).join(' · ');
  return text || `YouTube 视频 ${id}`;
}

export const engine = {
  id: 'gateway.search:youtube-transcripts-search-summaries-22348287',
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'YouTube 视频搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Node.js 教程'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = cleanText(query);
        if (!q) throw new Error('查询不能为空');

        const rawLimit = Math.trunc(Number(options?.recallLimit));
        const limit = Math.min(50, Math.max(1, Number.isFinite(rawLimit) ? rawLimit : 10));
        const data = await callUpstream(ctx, SOURCES.searchVideos, { query: q, limit });

        const results = [];
        for (const item of extractItems(data)) {
          const id = itemVideoId(item);
          if (!id) continue;
          results.push({
            ref: `${ADAPTER_ID}@video=${id}`,
            text: buildResultText(item, id),
          });
          if (results.length >= limit) break;
        }

        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: cleanText(error?.message) || '搜索失败' },
        };
      }
    },
  },
};
