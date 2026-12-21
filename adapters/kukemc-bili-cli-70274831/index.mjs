const ADAPTER = 'kukemc-bili-cli-70274831';
const VIDEO_RE = /^video=(BV[0-9A-Za-z]{10})$/;
const COMMENTS_RE = /^comments=video:(BV[0-9A-Za-z]{10}):(hot|time):(\d+)$/;
const PAGE_SIZE = 20;
const UPSTREAM_CODES = {
  not_found: 'OBJECT_NOT_FOUND',
  not_logged_in: 'OBJECT_AUTH_REQUIRED',
  auth_expired: 'OBJECT_AUTH_REQUIRED',
  invalid_argument: 'OBJECT_INVALID_REF'
};

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function stringField(value, key, fallback) {
  const item = isObject(value) ? value[key] : undefined;
  return typeof item === 'string' && item ? item : fallback;
}

function mapCode(code) {
  return UPSTREAM_CODES[code] || 'OBJECT_UPSTREAM_ERROR';
}

function upstreamFailure(info) {
  return fail(
    mapCode(stringField(info, 'code', '')),
    stringField(info, 'message', '上游读取失败')
  );
}

function normalizeThrown(error) {
  const code = stringField(error, 'code', '');
  if (code.startsWith('OBJECT_')) return error;
  return fail(mapCode(code), stringField(error, 'message', '上游调用失败'));
}

function contentText(result) {
  const items = Array.isArray(result.content) ? result.content : [];
  const first = items.find((item) => isObject(item) && typeof item.text === 'string');
  return first ? first.text.trim() : '';
}

function parseText(result) {
  const text = contentText(result);
  if (!text) throw fail('OBJECT_UPSTREAM_ERROR', '上游返回缺少文本内容');
  try {
    return JSON.parse(text);
  } catch (error) {
    throw fail('OBJECT_UPSTREAM_ERROR', `上游返回不是合法 JSON：${error.message}`);
  }
}

function rawPayload(result) {
  if (result.structuredContent != null) return result.structuredContent;
  return parseText(result);
}

function unwrap(payload) {
  if (!isObject(payload)) throw fail('OBJECT_UPSTREAM_ERROR', '上游响应不是对象');
  if (payload.ok === false) throw upstreamFailure(payload.error);
  if (payload.ok !== true) return payload;
  if (payload.data == null) throw fail('OBJECT_NOT_FOUND', '上游没有返回数据');
  return payload.data;
}

function decodeResult(result) {
  if (!isObject(result)) throw fail('OBJECT_UPSTREAM_ERROR', '上游 MCP 返回格式无效');
  if (result.isError) {
    throw fail('OBJECT_UPSTREAM_ERROR', contentText(result) || '上游工具执行失败');
  }
  return unwrap(rawPayload(result));
}

async function callTool(tool, args, ctx) {
  try {
    return decodeResult(await ctx.mcp.call(tool, args));
  } catch (error) {
    throw normalizeThrown(error);
  }
}

function commentRef(bvid, sort, page) {
  return `${ADAPTER}@comments=video:${bvid}:${sort}:${page}`;
}

function hasNextPage(page, data) {
  const total = Number(data.total);
  if (Number.isFinite(total)) return page * PAGE_SIZE < total;
  return Array.isArray(data.items) && data.items.length >= PAGE_SIZE;
}

function buildCommentLinks(bvid, sort, page, data) {
  const links = {};
  if (page > 1) {
    links.prev = { ref: commentRef(bvid, sort, page - 1), text: `第 ${page - 1} 页评论` };
  }
  if (hasNextPage(page, data)) {
    links.next = { ref: commentRef(bvid, sort, page + 1), text: `第 ${page + 1} 页评论` };
  }
  return links;
}

async function readVideo(bvid, ctx) {
  const data = await callTool('video_info', { video_id: bvid }, ctx);
  if (!isObject(data)) throw fail('OBJECT_UPSTREAM_ERROR', '上游视频响应格式无效');
  if (typeof data.bvid !== 'string') throw fail('OBJECT_NOT_FOUND', `找不到视频 ${bvid}`);
  return { type: 'video', data };
}

async function readComments(match, ctx) {
  const bvid = match[1];
  const sort = match[2];
  const page = Number(match[3]);
  if (!Number.isSafeInteger(page) || page < 1) {
    throw fail('OBJECT_INVALID_REF', '评论页码必须是正整数');
  }
  const data = await callTool(
    'comment_list',
    { target: bvid, type: 'video', sort, page },
    ctx
  );
  if (!isObject(data) || !Array.isArray(data.items)) {
    throw fail('OBJECT_UPSTREAM_ERROR', '上游评论响应格式无效');
  }
  return {
    type: 'comments',
    data,
    links: buildCommentLinks(bvid, sort, page, data)
  };
}

export async function resolve(address, context, ctx) {
  const video = VIDEO_RE.exec(address);
  if (video) return readVideo(video[1], ctx);
  const comments = COMMENTS_RE.exec(address);
  if (comments) return readComments(comments, ctx);
  throw fail('OBJECT_INVALID_REF', `未知地址：${address}`);
}
