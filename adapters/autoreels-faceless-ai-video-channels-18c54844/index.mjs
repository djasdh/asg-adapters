const SOURCES = {
  series: 'autoreels_list_series',
  videos: 'autoreels_list_videos',
};

const ID_KEYS = [
  'id',
  'seriesId',
  'series_id',
  'videoId',
  'video_id',
  'uuid',
];

const AUTH_PATTERN = /auth|unauthor|forbidden|api[ _-]?key|token|401|403/i;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function parseResult(result) {
  if (!result || result.isError) {
    const message = result?.content
      ?.map((part) => part?.text)
      .filter(Boolean)
      .join(' ') || '上游读取失败';
    throw fail(
      message,
      AUTH_PATTERN.test(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR',
    );
  }

  if (result.structuredContent) return result.structuredContent;

  const text = result.content?.find((part) => part?.type === 'text')?.text;
  if (!text) throw fail('上游未返回数据', 'OBJECT_UPSTREAM_ERROR');

  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游响应不是 JSON', 'OBJECT_UPSTREAM_ERROR');
  }
}

function extractRows(value, preferredKeys) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return null;

  for (const key of preferredKeys) {
    if (Array.isArray(value[key])) return value[key];
  }

  return Object.values(value).find(Array.isArray) ?? null;
}

function idOf(row) {
  if (!row || typeof row !== 'object') return null;

  for (const key of ID_KEYS) {
    const value = row[key];
    if (typeof value === 'string' && value) return value;
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }

  return null;
}

function textOf(row, id) {
  const value = row.title ?? row.name ?? row.topic ?? row.prompt ?? row.subject;
  return String(value || id).replace(/\s+/g, ' ').trim().slice(0, 240);
}

async function fetchRows(kind, ctx) {
  const result = await ctx.mcp.call(SOURCES[kind], {});
  const payload = parseResult(result);
  const keys = kind === 'series'
    ? ['series', 'shows', 'items', 'results', 'data']
    : ['videos', 'items', 'results', 'data'];
  const rows = extractRows(payload, keys);

  if (!rows) throw fail('上游列表响应中没有记录数组', 'OBJECT_UPSTREAM_ERROR');
  return rows;
}

function parseAddress(address) {
  const match = /^(collection|tv-show|video)=([^\s/]+)$/.exec(address);
  if (!match) throw fail('未知地址', 'OBJECT_INVALID_REF');

  const [, type, id] = match;
  if (type === 'collection' && id !== 'series' && id !== 'videos') {
    throw fail('未知集合', 'OBJECT_INVALID_REF');
  }

  return { type, id };
}

function findById(rows, id) {
  const row = rows.find((item) => idOf(item) === id);
  if (!row) throw fail('对象不存在', 'OBJECT_NOT_FOUND');
  return row;
}

function buildItems(rows, type) {
  return rows.map((row) => {
    const id = idOf(row);
    if (!id) throw fail('上游记录缺少标识', 'OBJECT_UPSTREAM_ERROR');

    return {
      ref: `autoreels-faceless-ai-video-channels-18c54844@${type}=${id}`,
      text: textOf(row, id),
    };
  });
}

export async function resolve(address, _options, ctx) {
  const { type, id } = parseAddress(address);

  if (type === 'collection') {
    const rows = await fetchRows(id, ctx);
    return {
      type: 'collection',
      data: { items: buildItems(rows, id === 'series' ? 'tv-show' : 'video') },
    };
  }

  if (type === 'tv-show') {
    const rows = await fetchRows('series', ctx);
    return { type: 'tv-show', data: findById(rows, id) };
  }

  const rows = await fetchRows('videos', ctx);
  return { type: 'video', data: findById(rows, id) };
}
