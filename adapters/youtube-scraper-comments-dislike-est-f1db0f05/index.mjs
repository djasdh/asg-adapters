const ADAPTER = 'youtube-scraper-comments-dislike-est-f1db0f05';
const ACTOR = 'yugenox/youtube-scraper';
const TOOL_DETAILS = 'yts_actor_details';
const TOOL_ACTOR = 'yts_actor';
const TOOL_RUN = 'yts_actor_run';
const TOOL_ITEMS = 'yts_dataset_items';

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const CHANNEL_REF = /^(?:@[A-Za-z0-9._-]{1,30}|UC[A-Za-z0-9_-]{22})$/;

const DATASET_KEYS = ['datasetId', 'dataset_id', 'defaultDatasetId', 'default_dataset_id'];
const RUN_KEYS = ['actorRunId', 'runId', 'run_id', 'id'];
const ITEM_KEYS = ['items', 'datasetItems', 'dataset_items', 'results'];
const STATUS_KEYS = ['status', 'state'];
const CHANNEL_META_KEYS = [
  'channelId', 'channel_id', 'channelName', 'channel_name', 'channelUrl', 'channel_url',
  'channelHandle', 'channel_handle', 'subscriberCount', 'subscribers'
];

const OK_STATUS = new Set(['SUCCEEDED', 'SUCCEEDED_WITH_WARNINGS']);
const BAD_STATUS = new Set(['FAILED', 'ABORTED', 'TIMED-OUT', 'TIMED_OUT']);

const FIELD_RULES = {
  search: {
    include: [[/search/, 4], [/quer/, 3], [/keyword/, 3], [/term/, 2]],
    exclude: [[/channel|video|url|playlist|comment|limit|max|sort|date|language|country|proxy/, 4]]
  },
  video: {
    include: [[/video/, 4], [/url|link|watch|shorts/, 2]],
    exclude: [[/channel|search|quer|keyword|term|comment|limit|max|sort|date|language|country|proxy/, 4]]
  },
  channel: {
    include: [[/channel/, 4], [/url|link|handle/, 2]],
    exclude: [[/search|quer|keyword|term|video|comment|limit|max|sort|date|language|country|proxy/, 4]]
  },
  limit: {
    include: [[/limit/, 3], [/max/, 2], [/count/, 1]],
    exclude: [[/comment|reply|page|offset|char|duration|length/, 4]]
  }
};

function fail(message, code = 'OBJECT_INVALID_REF') {
  throw Object.assign(new Error(message), { code });
}

function normalizeError(err) {
  if (err && err.code) return err;
  const message = err?.message || String(err);
  if (/401|403|unauthor|oauth|token|authentication/i.test(message)) {
    return Object.assign(new Error(`需要 Apify 授权或 Token：${message}`), { code: 'OBJECT_AUTH_REQUIRED' });
  }
  return Object.assign(new Error(message), { code: 'UPSTREAM_ERROR' });
}

function isObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function childrenOf(value) {
  if (Array.isArray(value)) return value;
  if (isObject(value)) return Object.values(value);
  return [];
}

function directValue(obj, keys) {
  if (!isObject(obj)) return null;
  for (const key of keys) {
    const value = obj[key];
    if (value !== undefined && value !== null) return value;
  }
  return null;
}

function findValue(obj, keys, depth = 0) {
  if (depth > 6) return null;
  const direct = directValue(obj, keys);
  if (direct != null) return direct;
  for (const child of childrenOf(obj)) {
    const found = findValue(child, keys, depth + 1);
    if (found != null) return found;
  }
  return null;
}

function upper(value) {
  return typeof value === 'string' ? value.toUpperCase() : '';
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function textOf(result) {
  const content = Array.isArray(result && result.content) ? result.content : [];
  return content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function parseText(text) {
  const trimmed = String(text).trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    // 尝试解析文本中的 JSON 代码块。
  }
  const match = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (match) {
    try {
      return JSON.parse(match[1].trim());
    } catch {
      // 保留原始文本，由调用方继续判断。
    }
  }
  return trimmed;
}

function parseResult(result) {
  if (result?.isError) {
    const message = textOf(result) || '上游工具返回错误';
    throw normalizeError(new Error(message));
  }
  if (result?.structuredContent !== undefined && result?.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = textOf(result);
  if (!text) fail('上游返回空响应', 'UPSTREAM_ERROR');
  return parseText(text);
}

async function callTool(ctx, name, args) {
  try {
    const result = await ctx.mcp.call(name, args);
    return parseResult(result);
  } catch (err) {
    throw normalizeError(err);
  }
}

function isSchemaNode(value) {
  return Boolean(value && typeof value === 'object' && value.type === 'object' && value.properties && typeof value.properties === 'object');
}

function findInputSchema(value, depth = 0) {
  if (depth > 5) return null;
  if (isSchemaNode(value)) return value;
  for (const child of childrenOf(value)) {
    const found = findInputSchema(child, depth + 1);
    if (found) return found;
  }
  return null;
}

function locateSchema(details) {
  const named = findValue(details, ['inputSchema', 'input_schema', 'actorInputSchema']);
  if (isSchemaNode(named)) return named;
  if (typeof named === 'string') {
    const parsed = parseText(named);
    if (isSchemaNode(parsed)) return parsed;
  }
  return findInputSchema(details);
}

async function getSchema(ctx) {
  const details = await callTool(ctx, TOOL_DETAILS, { actor: ACTOR });
  const schema = locateSchema(details);
  if (!schema) fail('无法从 fetch-actor-details 获取 Actor 输入 Schema', 'UPSTREAM_SCHEMA_UNAVAILABLE');
  return schema;
}

function acceptsText(def) {
  const type = def?.type;
  if (!type) return true;
  if (type === 'string') return true;
  if (type !== 'array') return false;
  const item = def.items;
  return !item || !item.type || item.type === 'string';
}

function acceptsNumber(def) {
  const type = def?.type;
  return !type || type === 'number' || type === 'integer';
}

function scoreText(text, rule) {
  let score = 0;
  for (const [pattern, weight] of rule.include) {
    if (pattern.test(text)) score += weight;
  }
  for (const [pattern, weight] of rule.exclude) {
    if (pattern.test(text)) score -= weight;
  }
  return score;
}

function pickField(props, kind, accepts) {
  const rule = FIELD_RULES[kind];
  let best = null;
  let bestScore = 0;
  for (const [key, def] of Object.entries(props || {})) {
    if (!accepts(def)) continue;
    const title = typeof def?.title === 'string' ? def.title : '';
    const label = `${key} ${title}`.toLowerCase();
    const score = scoreText(label, rule);
    if (score > bestScore) {
      best = key;
      bestScore = score;
    }
  }
  return best;
}

function wrapValue(def, value) {
  return def?.type === 'array' ? [value] : value;
}

function buildInput(schema, kind, value, limit) {
  const props = schema.properties;
  const field = pickField(props, kind, acceptsText);
  if (!field) fail(`Actor 输入 Schema 中找不到 ${kind} 字段`, 'UPSTREAM_SCHEMA_UNAVAILABLE');
  const input = { [field]: wrapValue(props[field], value) };
  const limitField = pickField(props, 'limit', acceptsNumber);
  if (limitField && Number.isFinite(limit)) {
    input[limitField] = Math.max(1, Math.trunc(limit));
  }
  return input;
}

function extractItems(payload) {
  if (Array.isArray(payload)) return payload;
  const direct = directValue(payload, ITEM_KEYS);
  if (Array.isArray(direct)) return direct;
  if (isObject(direct)) {
    const nested = directValue(direct, ITEM_KEYS);
    if (Array.isArray(nested)) return nested;
  }
  const data = directValue(payload, ['data', 'result', 'output']);
  if (isObject(data)) {
    const nested = directValue(data, ITEM_KEYS);
    if (Array.isArray(nested)) return nested;
  }
  return null;
}

async function waitForRun(payload, ctx) {
  let info = payload;
  for (let i = 0; i < 90; i += 1) {
    const status = upper(findValue(info, STATUS_KEYS));
    const datasetId = findValue(info, DATASET_KEYS);
    if (OK_STATUS.has(status)) return { datasetId, info };
    if (BAD_STATUS.has(status)) fail(`Actor 运行失败：${status}`, 'UPSTREAM_ERROR');
    const runId = findValue(info, RUN_KEYS);
    if (!runId) return { datasetId, info };
    info = await callTool(ctx, TOOL_RUN, { actorRunId: runId });
    if (extractItems(info)) return { datasetId: findValue(info, DATASET_KEYS), info };
    await sleep(2000);
  }
  return fail('等待 Actor 运行超时', 'UPSTREAM_TIMEOUT');
}

async function fetchDataset(datasetId, limit, ctx) {
  const args = { datasetId };
  if (Number.isFinite(limit)) args.limit = Math.max(1, Math.trunc(limit));
  const payload = await callTool(ctx, TOOL_ITEMS, args);
  const items = extractItems(payload);
  if (!items) fail('无法解析 Actor 数据集结果', 'UPSTREAM_ERROR');
  return items;
}

async function runActor(input, limit, ctx) {
  const payload = await callTool(ctx, TOOL_ACTOR, input);
  const direct = extractItems(payload);
  if (direct) return direct;
  const done = await waitForRun(payload, ctx);
  const inline = extractItems(done.info);
  if (inline) return inline;
  if (!done.datasetId) fail('Actor 运行完成但未返回数据集 ID', 'UPSTREAM_ERROR');
  return fetchDataset(done.datasetId, limit, ctx);
}

function isVideoId(value) {
  return typeof value === 'string' && VIDEO_ID.test(value);
}

function extractVideoId(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (isVideoId(text)) return text;
  const match = /(?:[?&]v=|\/shorts\/|\/embed\/|\/live\/|youtu\.be\/)([A-Za-z0-9_-]{11})/.exec(text);
  return match ? match[1] : null;
}

function videoIdOf(row, depth = 0) {
  if (!isObject(row) || depth > 2) return null;
  const direct = directValue(row, ['videoId', 'video_id', 'youtubeId', 'youtube_id']);
  if (isVideoId(direct)) return direct;
  for (const key of ['url', 'videoUrl', 'video_url', 'link', 'watchUrl', 'webpageUrl', 'inputUrl', 'id']) {
    const id = extractVideoId(row[key]);
    if (id) return id;
  }
  return isObject(row.video) ? videoIdOf(row.video, depth + 1) : null;
}

function parseChannelRef(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (CHANNEL_REF.test(text)) return text;
  const handle = /youtube\.com\/@([A-Za-z0-9._-]{1,30})/.exec(text);
  if (handle) return `@${handle[1]}`;
  const channel = /youtube\.com\/channel\/(UC[A-Za-z0-9_-]{22})/.exec(text);
  if (channel) return channel[1];
  return null;
}

function channelRefOf(row) {
  const candidates = [
    row?.channelUrl, row?.channel_url, row?.channel?.url, row?.channel?.handle,
    row?.channelHandle, row?.channel_handle, row?.channelId, row?.channel_id, row?.channel
  ];
  for (const candidate of candidates) {
    const ref = parseChannelRef(candidate);
    if (ref) return ref;
  }
  return null;
}

function firstText(obj, keys) {
  for (const key of keys) {
    const value = obj?.[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number') return String(value);
  }
  return '';
}

function sanitizeLine(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

function summarizeRow(row) {
  const title = firstText(row, ['title', 'videoTitle', 'name', 'caption', 'headline', 'text']);
  const channel = firstText(row, ['channelName', 'channel_name', 'channelTitle', 'author', 'owner']);
  const views = firstText(row, ['viewCount', 'views', 'view_count']);
  const likes = firstText(row, ['likeCount', 'likes', 'like_count']);
  const dislikes = firstText(row, ['dislikeCount', 'dislikeEstimate', 'estimatedDislikes', 'dislikes']);
  const comments = firstText(row, ['commentCount', 'commentsCount', 'comments_count']);
  const url = firstText(row, ['url', 'videoUrl', 'video_url', 'link', 'watchUrl']);
  const parts = [
    title,
    channel && `频道 ${channel}`,
    views && `播放 ${views}`,
    likes && `赞 ${likes}`,
    dislikes && `点踩估计 ${dislikes}`,
    comments && `评论 ${comments}`,
    url
  ].filter(Boolean);
  return sanitizeLine(parts.join(' | '));
}

function summaryFor(row, fallback) {
  return summarizeRow(row) || `YouTube 结果 ${fallback}`;
}

function findVideoRow(rows, id) {
  for (const row of rows) {
    if (isObject(row) && videoIdOf(row) === id) return row;
  }
  return null;
}

function videoLinks(row) {
  const channel = channelRefOf(row);
  if (!channel) return undefined;
  return {
    channel: {
      ref: `${ADAPTER}@channel=${channel}`,
      text: '所属频道'
    }
  };
}

function channelMeta(row) {
  const nested = row.channel;
  if (isObject(nested)) return { ...nested };
  const meta = {};
  for (const key of CHANNEL_META_KEYS) {
    if (row[key] !== undefined && row[key] !== null) meta[key] = row[key];
  }
  return meta;
}

function buildChannelData(value, rows) {
  const first = rows.find((row) => isObject(row)) || {};
  return {
    channelRef: value,
    channel: channelMeta(first),
    videos: rows
  };
}

function channelLinks(rows) {
  for (const row of rows) {
    const id = videoIdOf(row);
    if (id) {
      return {
        video: {
          ref: `${ADAPTER}@video=${id}`,
          text: '频道中的视频'
        }
      };
    }
  }
  return undefined;
}

async function resolveVideo(id, ctx) {
  if (!VIDEO_ID.test(id)) fail('视频地址应为 11 位 YouTube 视频 ID');
  const schema = await getSchema(ctx);
  const canonical = `https://www.youtube.com/watch?v=${id}`;
  const input = buildInput(schema, 'video', canonical, 1);
  const rows = await runActor(input, 1, ctx);
  const row = findVideoRow(rows, id);
  if (!row) fail('未找到该视频', 'OBJECT_NOT_FOUND');
  const url = firstText(row, ['url', 'videoUrl', 'video_url', 'link', 'watchUrl']) || canonical;
  const data = { ...row, videoId: id, url };
  const links = videoLinks(row);
  const result = { type: 'video', data };
  if (links) result.links = links;
  return result;
}

async function resolveChannel(value, ctx) {
  if (!CHANNEL_REF.test(value)) fail('频道地址应为 @handle 或 UC 开头的频道 ID');
  const schema = await getSchema(ctx);
  const url = value.startsWith('@')
    ? `https://www.youtube.com/${value}`
    : `https://www.youtube.com/channel/${value}`;
  const input = buildInput(schema, 'channel', url, 20);
  const rows = await runActor(input, 20, ctx);
  if (!rows.length) fail('未找到该频道的视频', 'OBJECT_NOT_FOUND');
  const links = channelLinks(rows);
  const result = { type: 'channel', data: buildChannelData(value, rows) };
  if (links) result.links = links;
  return result;
}

export async function resolve(address, _options, ctx) {
  const match = /^(video|channel)=(.+)$/.exec(String(address || ''));
  if (!match) fail('未知地址，应为 video=<ID> 或 channel=<@handle|UC...>');
  if (match[1] === 'video') return resolveVideo(match[2], ctx);
  return resolveChannel(match[2], ctx);
}

function clampLimit(value, fallback, max) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return fallback;
  return Math.min(Math.trunc(number), max);
}

function rowToSearchResult(row) {
  if (!isObject(row)) return null;
  const videoId = videoIdOf(row);
  if (videoId) {
    return {
      ref: `${ADAPTER}@video=${videoId}`,
      text: summaryFor(row, videoId)
    };
  }
  const channel = channelRefOf(row);
  if (channel) {
    return {
      ref: `${ADAPTER}@channel=${channel}`,
      text: summaryFor(row, channel)
    };
  }
  return null;
}

function rowsToSearchResults(rows) {
  const results = [];
  const seen = new Set();
  for (const row of rows) {
    const item = rowToSearchResult(row);
    if (!item || seen.has(item.ref)) continue;
    seen.add(item.ref);
    results.push(item);
  }
  return results;
}

function searchError(started, message) {
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: { kind: 'api', message }
  };
}

export const engine = {
  id: `gateway.search:${ADAPTER}`,
  group: 'gateway.search',
  name: 'youtube-scraper',
  displayName: 'YouTube 视频搜索（评论与点踩估计）',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'YouTube MCP 服务器教程',
        'Apify YouTube scraper review'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const text = String(query || '').trim();
        if (!text) return searchError(started, '查询不能为空');
        const limit = clampLimit(options?.recallLimit, 5, 20);
        const schema = await getSchema(ctx);
        const input = buildInput(schema, 'search', text, limit);
        const rows = await runActor(input, limit, ctx);
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: rowsToSearchResults(rows)
        };
      } catch (err) {
        return searchError(started, err?.message || String(err));
      }
    }
  }
};
