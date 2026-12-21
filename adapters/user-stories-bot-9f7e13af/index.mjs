const ADAPTER_ID = 'user-stories-bot-9f7e13af';

const SOURCES = {
  runStatus: 'user_stories_bot_run_status',
  videosList: 'user_stories_bot_videos_list',
  storiesGet: 'user_stories_bot_stories_get'
};

function fail(message, code = 'UPSTREAM_ERROR') {
  return Object.assign(new Error(message), { code });
}

function invalidRef() {
  return fail('无效的对象地址', 'OBJECT_INVALID_REF');
}

function notFound(message) {
  return fail(message, 'OBJECT_NOT_FOUND');
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

function encodePart(value) {
  if (!isNonEmptyString(value)) throw invalidRef();
  return encodeURIComponent(value);
}

function decodePart(value) {
  try {
    const decoded = decodeURIComponent(value);
    if (!decoded) throw new Error('empty');
    return decoded;
  } catch {
    throw invalidRef();
  }
}

function runRef(runId) {
  return `${ADAPTER_ID}@run=${encodePart(runId)}`;
}

function videoRef(runId, name) {
  return `${ADAPTER_ID}@video=${encodePart(runId)}/${encodePart(name)}`;
}

function storiesRef(runId) {
  return `${ADAPTER_ID}@stories=${encodePart(runId)}`;
}

function videosRef(repo, cursor) {
  const base = `${ADAPTER_ID}@videos=${encodePart(repo)}`;
  return cursor ? `${base}?cursor=${encodePart(cursor)}` : base;
}

function contentText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const block = content.find(item => item?.type === 'text' && typeof item.text === 'string');
  return block ? block.text : '';
}

function upstreamError(label, result) {
  const message = contentText(result).trim();
  const lower = message.toLowerCase();
  let code = 'UPSTREAM_ERROR';
  if (lower.includes('not found')) {
    code = 'OBJECT_NOT_FOUND';
  } else if (
    lower.includes('not available to this key') ||
    lower.includes('unauthorized') ||
    lower.includes('forbidden') ||
    lower.includes('api key')
  ) {
    code = 'OBJECT_AUTH_REQUIRED';
  }
  return fail(`${label} 失败：${message || '上游返回错误'}`, code);
}

function parsePayload(result, label) {
  let data = result?.structuredContent;
  if (data == null) {
    const text = contentText(result).trim();
    if (!text) throw fail(`${label} 返回为空`);
    try {
      data = JSON.parse(text);
    } catch {
      throw fail(`${label} 返回了无法解析的内容`);
    }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw fail(`${label} 返回格式异常`);
  }
  return data;
}

async function callTool(ctx, source, label, args) {
  const result = await ctx.mcp.call(source, args);
  if (result?.isError) throw upstreamError(label, result);
  return parsePayload(result, label);
}

async function fetchRun(ctx, runId) {
  const data = await callTool(ctx, SOURCES.runStatus, '查询运行状态', { runId });
  if (!isNonEmptyString(data.status)) throw fail('运行状态返回格式异常');
  if (data.runId != null && String(data.runId) !== runId) {
    throw fail('上游返回了不匹配的运行记录');
  }
  return data;
}

function addVideoLinks(links, runId, videos) {
  for (const video of videos) {
    if (!video || !isNonEmptyString(video.name)) continue;
    links[`video:${video.name}`] = {
      ref: videoRef(runId, video.name),
      text: isNonEmptyString(video.title) ? video.title : video.name
    };
  }
}

async function resolveRun(runId, ctx) {
  const data = await fetchRun(ctx, runId);
  const links = {};
  if (data.status === 'succeeded') {
    if (Array.isArray(data.videos)) addVideoLinks(links, runId, data.videos);
    links.stories = { ref: storiesRef(runId), text: '用户故事与演示步骤' };
  }
  return { type: 'run', data, links };
}

async function resolveVideo(runId, name, ctx) {
  const data = await fetchRun(ctx, runId);
  if (data.status !== 'succeeded' || !Array.isArray(data.videos)) {
    throw notFound('该运行没有已完成的演示视频');
  }
  const video = data.videos.find(item => item && item.name === name);
  if (!video) throw notFound('该运行中不存在指定视频');
  return {
    type: 'video',
    data: { ...video, runId },
    links: { run: { ref: runRef(runId), text: runId } }
  };
}

async function resolveStories(runId, ctx) {
  const data = await callTool(ctx, SOURCES.storiesGet, '读取用户故事', { runId });
  if (!Array.isArray(data.stories) || !Array.isArray(data.steps)) {
    throw fail('用户故事返回格式异常');
  }
  return {
    type: 'stories',
    data,
    links: { run: { ref: runRef(runId), text: runId } }
  };
}

function splitVideoRows(rows) {
  const items = [];
  const embedded = [];
  for (const row of rows) {
    const addressable = row && row.kind === 'run' && isNonEmptyString(row.runId) && isNonEmptyString(row.name);
    if (addressable) {
      items.push({
        ref: videoRef(row.runId, row.name),
        text: isNonEmptyString(row.title) ? row.title : row.name
      });
    } else {
      embedded.push(row);
    }
  }
  return { items, embedded };
}

async function resolveVideos(repo, cursor, ctx) {
  const args = { repo, limit: 50 };
  if (cursor) args.cursor = cursor;
  const data = await callTool(ctx, SOURCES.videosList, '列出仓库视频', args);
  if (!Array.isArray(data.videos)) throw fail('视频列表返回格式异常');

  const { items, embedded } = splitVideoRows(data.videos);
  const nextCursor = isNonEmptyString(data.nextCursor) ? data.nextCursor : null;
  const page = {
    repo: isNonEmptyString(data.repo) ? data.repo : repo,
    items,
    embedded
  };
  const links = {};
  if (nextCursor) {
    page.nextCursor = nextCursor;
    links.next = { ref: videosRef(repo, nextCursor), text: '下一页' };
  }
  return { type: 'collection', data: page, links };
}

export async function resolve(address, options, ctx) {
  if (!isNonEmptyString(address)) throw invalidRef();

  if (address.startsWith('run=')) {
    return resolveRun(decodePart(address.slice(4)), ctx);
  }

  const video = /^video=([^/]+)\/([^/]+)$/.exec(address);
  if (video) {
    return resolveVideo(decodePart(video[1]), decodePart(video[2]), ctx);
  }

  if (address.startsWith('stories=')) {
    return resolveStories(decodePart(address.slice(8)), ctx);
  }

  const videos = /^videos=([^?]+)(?:\?cursor=(.*))?$/.exec(address);
  if (videos) {
    const cursor = videos[2] === undefined ? null : decodePart(videos[2]);
    return resolveVideos(decodePart(videos[1]), cursor, ctx);
  }

  throw invalidRef();
}
