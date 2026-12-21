const ADAPTER_ID = 'henrycrawl-youtube-42db8655';
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const MAX_UPSTREAM_MESSAGE = 300;

const OBJECTS = {
  transcript: {
    source: 'henrycrawl_youtube_transcript',
    build(value) {
      return { url: videoUrl(value), max_results: 1 };
    }
  },
  comments: {
    source: 'henrycrawl_youtube_comments',
    build(value) {
      return { url: videoUrl(value), max_results: 100, sort: 'top' };
    }
  },
  usage: {
    source: 'henrycrawl_account_usage',
    build(value) {
      if (value !== 'current') throw invalidRef('usage 对象仅支持 usage=current');
      return {};
    }
  }
};

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function videoUrl(id) {
  if (!VIDEO_ID.test(id)) {
    throw invalidRef('视频 ID 应为 11 位 YouTube 视频标识');
  }
  return `https://www.youtube.com/watch?v=${id}`;
}

function parseAddress(address) {
  const match = /^([a-z]+)=(.+)$/.exec(address);
  const spec = match && OBJECTS[match[1]];
  if (!spec) {
    throw invalidRef(`未知地址，请使用 ${ADAPTER_ID}@transcript=<视频ID>、@comments=<视频ID> 或 @usage=current`);
  }
  return { type: match[1], spec, value: match[2] };
}

function contentText(result) {
  const parts = result?.content;
  if (!Array.isArray(parts)) return '';
  const textPart = parts.find((part) => part?.type === 'text' && typeof part.text === 'string');
  return textPart ? textPart.text : '';
}

function parseText(text) {
  if (!text) {
    throw Object.assign(new Error('上游未返回可解析的 JSON 内容'), { code: 'OBJECT_UPSTREAM_ERROR' });
  }
  try {
    return JSON.parse(text);
  } catch {
    throw Object.assign(new Error('上游返回的内容不是有效 JSON'), { code: 'OBJECT_UPSTREAM_ERROR' });
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function upstreamError(message) {
  const detail = String(message || '').replace(/\s+/g, ' ').trim().slice(0, MAX_UPSTREAM_MESSAGE);
  const needsAuth = /license|api[- ]?key|unauthor|forbidden|plan|payment|credit|401|403/i.test(detail);
  const code = needsAuth ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR';
  const text = needsAuth
    ? '需要有效的 HenryCrawl 许可，或当前许可不包含该工具'
    : `上游读取失败${detail ? `：${detail}` : ''}`;
  return Object.assign(new Error(text), { code });
}

function parseResult(result) {
  if (result?.isError) throw upstreamError(contentText(result));
  const data = result?.structuredContent ?? parseText(contentText(result));
  if (!isPlainObject(data)) {
    throw Object.assign(new Error('上游返回的数据不是 JSON 对象'), { code: 'OBJECT_UPSTREAM_ERROR' });
  }
  return data;
}

export async function resolve(address, _options, ctx) {
  const { type, spec, value } = parseAddress(address);
  const args = spec.build(value);
  const result = await ctx.mcp.call(spec.source, args);
  return { type, data: parseResult(result) };
}
