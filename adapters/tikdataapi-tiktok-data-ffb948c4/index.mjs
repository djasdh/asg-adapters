const ADAPTER = 'tikdataapi-tiktok-data-ffb948c4';
const AUTH_RE = /(unauthor|forbidden|invalid[_\s-]?key|api[_\s-]?key|oauth|authentication|401|403|402|insufficient|quota|payment|credit|balance)/i;
const NOT_FOUND_RE = /(not[_\s-]?found|404|does not exist|unknown (user|video|hashtag|comment))/i;
const COMMENT_PAGE_SIZE = 20;
const COMMENT_MAX_PAGES = 10;

function err(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function oneLine(value, max) {
  const s = String(value ?? '').replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

function hasAny(obj, keys) {
  return keys.some((key) => {
    const value = obj[key];
    return (typeof value === 'string' && value.length > 0) || typeof value === 'number';
  });
}

function hasCursor(cursor) {
  return cursor !== undefined && cursor !== null && cursor !== '' && cursor !== 0;
}

function decodeInput(raw) {
  const s = String(raw ?? '').trim();
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function contentText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function upstreamError(message) {
  const text = oneLine(message || '上游返回错误', 300);
  let code = 'UPSTREAM_ERROR';
  if (AUTH_RE.test(text)) code = 'OBJECT_AUTH_REQUIRED';
  else if (NOT_FOUND_RE.test(text)) code = 'OBJECT_NOT_FOUND';
  return err(code, 'tikdataapi 调用失败: ' + text);
}

function payloadOf(result) {
  if (result?.isError) throw upstreamError(contentText(result));
  if (isRecord(result?.structuredContent)) return result.structuredContent;
  const text = contentText(result);
  if (!text) throw err('UPSTREAM_ERROR', '上游响应为空');
  try {
    const parsed = JSON.parse(text);
    if (!isRecord(parsed)) throw new Error('not object');
    return parsed;
  } catch (e) {
    if (e?.code) throw e;
    throw err('UPSTREAM_ERROR', '上游响应不是有效 JSON 对象');
  }
}

async function callTool(tool, args, ctx) {
  try {
    const result = await ctx.mcp.call(tool, args);
    return payloadOf(result);
  } catch (e) {
    if (e?.code) throw e;
    throw upstreamError(e?.message || e);
  }
}

function pickEntity(payload, keys) {
  const root = isRecord(payload) && payload.data !== undefined ? payload.data : payload;
  if (Array.isArray(root)) return root[0];
  if (!isRecord(root)) return null;
  for (const key of keys) {
    if (isRecord(root[key])) return root[key];
  }
  return root;
}

function pickList(payload, keys) {
  const root = isRecord(payload) && payload.data !== undefined ? payload.data : payload;
  if (Array.isArray(root)) {
    return { items: root, next: payload?.next_cursor ?? root.next_cursor ?? null };
  }
  if (!isRecord(root)) return { items: [], next: null };
  let items = [];
  for (const key of keys) {
    if (Array.isArray(root[key])) {
      items = root[key];
      break;
    }
  }
  const next = payload?.next_cursor ?? root.next_cursor ?? null;
  return { items, next };
}

function cleanUsername(raw) {
  let s = decodeInput(raw);
  const fromUrl = /tiktok\.com\/@([A-Za-z0-9_.]+)/i.exec(s);
  if (fromUrl) s = fromUrl[1];
  s = s.replace(/^@/, '');
  if (!/^[A-Za-z0-9_.]{1,64}$/.test(s)) {
    throw err('OBJECT_INVALID_REF', '无效的 TikTok 用户名');
  }
  return s;
}

function cleanVideoId(raw) {
  const s = decodeInput(raw);
  const match = /\/video\/(\d{8,25})/.exec(s) || /^(\d{8,25})$/.exec(s);
  if (!match) throw err('OBJECT_INVALID_REF', '无效的 TikTok 视频 ID 或 URL');
  return match[1];
}

function cleanHashtag(raw) {
  let s = decodeInput(raw);
  const fromUrl = /tiktok\.com\/tag\/([^/?#]+)/i.exec(s);
  if (fromUrl) s = fromUrl[1];
  s = s.replace(/^#/, '').trim();
  if (!/^[\p{L}\p{N}_]{1,100}$/u.test(s)) {
    throw err('OBJECT_INVALID_REF', '无效的 TikTok 话题标签');
  }
  return s;
}

function pickAuthor(obj) {
  const author = isRecord(obj.author) ? obj.author : obj;
  const name = author.unique_id ?? author.username ?? obj.author_unique_id ?? obj.author_name;
  if (typeof name !== 'string' || !/^[A-Za-z0-9_.]{1,64}$/.test(name)) return null;
  return name;
}

async function resolveProfile(address, ctx) {
  const user = cleanUsername(address);
  const payload = await callTool('get_user', { user }, ctx);
  const data = pickEntity(payload, ['user', 'profile', 'item']);
  if (!isRecord(data) || !hasAny(data, ['id', 'uid', 'unique_id', 'username', 'nickname'])) {
    throw err('OBJECT_NOT_FOUND', '未找到该 TikTok 用户');
  }
  return { type: 'profile', data };
}

async function resolveVideo(address, ctx) {
  const video = cleanVideoId(address);
  const payload = await callTool('get_video', { video }, ctx);
  const data = pickEntity(payload, ['video', 'item']);
  if (!isRecord(data) || !hasAny(data, ['id', 'video_id', 'aweme_id', 'desc'])) {
    throw err('OBJECT_NOT_FOUND', '未找到该 TikTok 视频');
  }
  const author = pickAuthor(data);
  if (!author) return { type: 'video', data };
  return {
    type: 'video',
    data,
    links: {
      author: { ref: `${ADAPTER}@profile=${author}`, text: '作者主页' }
    }
  };
}

async function resolveHashtag(address, ctx) {
  const hashtag = cleanHashtag(address);
  const payload = await callTool('get_hashtag', { hashtag }, ctx);
  const data = pickEntity(payload, ['hashtag', 'challenge', 'item']);
  if (!isRecord(data) || !hasAny(data, ['id', 'name', 'hashtag', 'title'])) {
    throw err('OBJECT_NOT_FOUND', '未找到该 TikTok 话题标签');
  }
  return { type: 'hashtag', data };
}

async function findComment(video, position, ctx) {
  let cursor;
  let remaining = position;
  for (let page = 0; page < COMMENT_MAX_PAGES; page += 1) {
    const args = { video, count: COMMENT_PAGE_SIZE };
    if (cursor) args.cursor = cursor;
    const payload = await callTool('get_comments', args, ctx);
    const { items, next } = pickList(payload, ['comments', 'items', 'results']);
    if (remaining <= items.length) {
      const item = items[remaining - 1];
      if (!isRecord(item)) throw err('UPSTREAM_ERROR', '评论数据格式异常');
      return item;
    }
    remaining -= items.length;
    if (!items.length || !hasCursor(next)) break;
    cursor = next;
  }
  throw err('OBJECT_NOT_FOUND', '未找到指定位置的评论（最多检查前 200 条）');
}

async function resolveComment(address, ctx) {
  const match = /^(\d{8,25})#(\d{1,6})$/.exec(String(address || ''));
  if (!match) throw err('OBJECT_INVALID_REF', '评论地址应为 <视频ID>#<1起始位置>');
  const position = Number(match[2]);
  if (position < 1 || position > COMMENT_PAGE_SIZE * COMMENT_MAX_PAGES) {
    throw err('OBJECT_INVALID_REF', '评论位置需在 1 到 200 之间');
  }
  const video = match[1];
  const data = await findComment(video, position, ctx);
  return {
    type: 'comment',
    data,
    links: {
      video: { ref: `${ADAPTER}@video=${video}`, text: '所属视频' }
    }
  };
}

export async function resolve(address, options, ctx) {
  const text = String(address || '');
  const index = text.indexOf('=');
  if (index < 1) throw err('OBJECT_INVALID_REF', '未知的 TikTok 对象地址');
  const key = text.slice(0, index);
  const value = text.slice(index + 1);
  switch (key) {
    case 'profile':
      return resolveProfile(value, ctx);
    case 'video':
      return resolveVideo(value, ctx);
    case 'hashtag':
      return resolveHashtag(value, ctx);
    case 'comment':
      return resolveComment(value, ctx);
    default:
      throw err('OBJECT_INVALID_REF', '未知的 TikTok 对象类型');
  }
}

function cleanQuery(query) {
  const q = oneLine(query, 200);
  if (!q) throw err('OBJECT_INVALID_REF', '搜索关键词不能为空');
  return q;
}

function searchCount(limit) {
  const n = Number(limit);
  if (!Number.isFinite(n) || n <= 0) return 10;
  return Math.min(20, Math.floor(n));
}

function numericId(value) {
  const text = String(value ?? '').trim();
  return /^\d{8,25}$/.test(text) ? text : '';
}

function videoResult(video) {
  const id = numericId(video.id ?? video.video_id ?? video.aweme_id);
  if (!id) return null;
  const author = pickAuthor(video);
  const desc = oneLine(video.desc ?? video.title ?? video.caption ?? '', 180);
  const stats = isRecord(video.stats) ? video.stats : isRecord(video.statistics) ? video.statistics : {};
  const plays = Number(stats.play_count ?? video.play_count);
  const parts = [desc || 'TikTok 视频 ' + id];
  if (author) parts.push('@' + author);
  if (Number.isFinite(plays)) parts.push('播放 ' + plays);
  return { ref: `${ADAPTER}@video=${id}`, text: oneLine(parts.join(' | '), 500) };
}

export const engine = {
  id: `gateway.search:${ADAPTER}`,
  group: 'gateway.search',
  name: ADAPTER,
  displayName: 'TikTok 视频搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['street food', '猫']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = cleanQuery(query);
        const count = searchCount(options?.recallLimit);
        const payload = await callTool('search_videos', { query: q, count }, ctx);
        const { items } = pickList(payload, ['videos', 'items', 'results']);
        const results = items
          .filter(isRecord)
          .map(videoResult)
          .filter(Boolean)
          .slice(0, count);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (e) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: String(e?.message || e) }
        };
      }
    }
  }
};
