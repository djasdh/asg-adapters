const ADAPTER = 'transcriptfetch-7c6fd964';

function coded(message, code) {
  return Object.assign(new Error(message), { code });
}

function clean(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function decodePart(value) {
  try {
    const decoded = decodeURIComponent(value);
    if (!decoded.trim()) throw new Error('empty');
    return decoded;
  } catch {
    throw coded('地址参数无效', 'OBJECT_INVALID_REF');
  }
}

function responseText(response) {
  if (!response || typeof response !== 'object') return '';
  const content = Array.isArray(response.content) ? response.content : [];
  return content
    .filter((item) => item && item.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n');
}

function upstreamError(response, action) {
  const message = responseText(response) || `${action}失败`;
  const authFailed = /api[\s_-]?key|unauthori[sz]ed|authenticat|credential|\b401\b|\b403\b/i.test(message);
  throw coded(message, authFailed ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR');
}

function readPayload(response, action) {
  if (!response || typeof response !== 'object') {
    throw coded(`${action}失败`, 'OBJECT_UPSTREAM_ERROR');
  }
  if (response.isError) upstreamError(response, action);
  if (response.structuredContent != null) return response.structuredContent;

  const text = responseText(response).trim();
  if (!text) throw coded(`${action}返回为空`, 'OBJECT_UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    throw coded(`${action}返回的不是 JSON`, 'OBJECT_UPSTREAM_ERROR');
  }
}

function objectData(value, action) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw coded(`${action}返回格式无效`, 'OBJECT_UPSTREAM_ERROR');
  }
  return value;
}

function videoLocator(row) {
  if (!row || typeof row !== 'object') return '';
  for (const key of ['url', 'video_id', 'videoId']) {
    if (typeof row[key] === 'string' && row[key].trim()) return row[key].trim();
  }
  return '';
}

function transcriptRef(video) {
  return `${ADAPTER}@transcript=${encodeURIComponent(video)}`;
}

function resultText(row, video) {
  const title = clean(row && row.title);
  return title && title !== video ? `${title} (${video})` : video;
}

function searchLimit(options, total) {
  const wanted = options && options.recallLimit;
  if (typeof wanted === 'number' && Number.isFinite(wanted) && wanted > 0) {
    return Math.min(Math.floor(wanted), total);
  }
  return total;
}

async function resolveTranscript(raw, ctx) {
  const video = decodePart(raw);
  const response = await ctx.mcp.call('transcriptfetch_get_transcript', { video });
  const data = objectData(readPayload(response, '读取文字稿'), '读取文字稿');
  return { type: 'transcript', data };
}

async function resolveChannel(raw, ctx) {
  const channel = decodePart(raw);
  const response = await ctx.mcp.call('transcriptfetch_list_channel_videos', { channel });
  const data = objectData(readPayload(response, '读取频道视频'), '读取频道视频');
  return { type: 'channel', data };
}

export async function resolve(address, options, ctx) {
  const text = typeof address === 'string' ? address : '';
  const transcript = /^transcript=([\s\S]+)$/.exec(text);
  if (transcript) return resolveTranscript(transcript[1], ctx);

  const channel = /^channel=([\s\S]+)$/.exec(text);
  if (channel) return resolveChannel(channel[1], ctx);

  throw coded('未知地址', 'OBJECT_INVALID_REF');
}

export const engine = {
  id: 'gateway.search:transcriptfetch-7c6fd964',
  group: 'gateway.search',
  name: 'transcriptfetch',
  displayName: 'TranscriptFetch 视频搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['how transformers work', 'lexfridman podcast']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = clean(query);
        if (!q) throw new Error('查询不能为空');

        const response = await ctx.mcp.call('transcriptfetch_search_videos', { query: q });
        const payload = readPayload(response, '搜索视频');
        const rows = Array.isArray(payload && payload.videos) ? payload.videos : [];
        const limit = searchLimit(options, rows.length);
        const results = [];

        for (const row of rows) {
          if (results.length >= limit) break;
          const video = videoLocator(row);
          if (!video) continue;
          results.push({ ref: transcriptRef(video), text: clean(resultText(row, video)) });
        }

        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: clean(error && error.message ? error.message : error) }
        };
      }
    }
  }
};
