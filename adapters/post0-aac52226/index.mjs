const NS = 'post0-aac52226';
const INVALID = 'OBJECT_INVALID_REF';
const NOT_FOUND = 'OBJECT_NOT_FOUND';
const AUTH = 'OBJECT_AUTH_REQUIRED';
const UPSTREAM = 'UPSTREAM_ERROR';

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function makeRef(address) {
  return `${NS}@${address}`;
}

function toNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : undefined;
}

function resultText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const hit = content.find((item) => item && typeof item.text === 'string');
  if (hit) return hit.text;
  return typeof result?.message === 'string' ? result.message : '';
}

function upstreamFailure(result) {
  const message = resultText(result) || '上游读取失败';
  const needsAuth = /unauthor|oauth|token|login|401|403|forbidden/i.test(message);
  return fail(needsAuth ? AUTH : UPSTREAM, message.slice(0, 300));
}

function decodeResult(result) {
  if (!result) throw fail(UPSTREAM, '上游无响应');
  if (result.isError) throw upstreamFailure(result);
  if (result.structuredContent !== undefined) return result.structuredContent;
  const text = resultText(result);
  if (!text) throw fail(UPSTREAM, '上游响应为空');
  try {
    return JSON.parse(text);
  } catch {
    throw fail(UPSTREAM, '上游响应不是可解析的 JSON');
  }
}

async function callJson(ctx, tool, args) {
  return decodeResult(await ctx.mcp.call(tool, args));
}

function pickArray(data, keys) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return null;
  for (const key of keys) {
    if (Array.isArray(data[key])) return data[key];
  }
  if (data.data && data.data !== data) return pickArray(data.data, keys);
  return null;
}

async function listPage(ctx, tool, keys, page) {
  const data = await callJson(ctx, tool, { page });
  const items = pickArray(data, keys);
  if (!items) throw fail(UPSTREAM, '上游列表响应缺少数据数组');
  return { data, items };
}

function nextFromMeta(meta, page, count) {
  if (!meta || typeof meta !== 'object') return undefined;
  if (typeof meta.hasMore === 'boolean') return meta.hasMore;
  if (typeof meta.hasNext === 'boolean') return meta.hasNext;
  const pages = toNumber(meta.totalPages ?? meta.pages);
  if (pages !== undefined) return page < pages;
  const total = toNumber(meta.total ?? meta.totalCount ?? meta.count);
  if (total !== undefined) return page * count < total;
  return undefined;
}

function hasNext(data, page, count) {
  const flag = nextFromMeta(data, page, count);
  if (flag !== undefined) return flag;
  return count >= 20;
}

function pageLinks(base, page, next) {
  const links = {};
  if (page > 1) links.prev = { ref: makeRef(`${base}=${page - 1}`), text: '上一页' };
  if (next) links.next = { ref: makeRef(`${base}=${page + 1}`), text: '下一页' };
  return links;
}

function textOf(item) {
  if (!item || typeof item !== 'object') {
    return String(item ?? '未命名记录').slice(0, 200);
  }
  const raw = item.content ?? item.title ?? item.name ?? item.path ?? item.url ?? '';
  const text = typeof raw === 'string' ? raw : JSON.stringify(raw);
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  return (clean || '未命名记录').slice(0, 200);
}

function mediaKind(item) {
  const parts = [item?.type, item?.mimeType, item?.mime, item?.extension, item?.name, item?.path, item?.url];
  const hint = parts.filter((value) => typeof value === 'string').join(' ').toLowerCase();
  if (/video|\.(mp4|mov|webm|m4v|avi|mkv)\b/.test(hint)) return 'video';
  return 'image';
}

async function postListPage(ctx, page) {
  const { data, items } = await listPage(ctx, 'posts-list', ['posts', 'items', 'results'], page);
  const records = items.map((item, index) => ({
    ref: makeRef(`post=${page}:${index}`),
    text: textOf(item)
  }));
  return {
    type: 'post-list',
    data: { page, items: records },
    links: pageLinks('post-list', page, hasNext(data, page, items.length))
  };
}

function mediaRecords(page, items) {
  const counters = { image: 0, video: 0 };
  return items.map((item) => {
    const kind = mediaKind(item);
    const index = counters[kind]++;
    return { ref: makeRef(`${kind}=${page}:${index}`), text: textOf(item) };
  });
}

async function mediaListPage(ctx, page) {
  const { data, items } = await listPage(ctx, 'media-list', ['media', 'items', 'results'], page);
  return {
    type: 'media-list',
    data: { page, items: mediaRecords(page, items) },
    links: pageLinks('media-list', page, hasNext(data, page, items.length))
  };
}

async function pickPost(ctx, match) {
  const page = Number(match[1]);
  const index = Number(match[2]);
  const { items } = await listPage(ctx, 'posts-list', ['posts', 'items', 'results'], page);
  const item = items[index];
  if (!item) throw fail(NOT_FOUND, '指定帖子在该列表中不存在');
  return { type: 'post', data: item };
}

async function pickMedia(ctx, match) {
  const kind = match[1];
  const page = Number(match[2]);
  const ordinal = Number(match[3]);
  const { items } = await listPage(ctx, 'media-list', ['media', 'items', 'results'], page);
  const picked = items.filter((item) => mediaKind(item) === kind)[ordinal];
  if (!picked) throw fail(NOT_FOUND, `第 ${page} 页不存在第 ${ordinal + 1} 个 ${kind} 媒体`);
  return { type: kind, data: picked };
}

export async function resolve(address, options, ctx) {
  const routes = [
    [/^post-list=(\d+)$/, (match) => postListPage(ctx, Number(match[1]))],
    [/^media-list=(\d+)$/, (match) => mediaListPage(ctx, Number(match[1]))],
    [/^post=(\d+):(\d+)$/, (match) => pickPost(ctx, match)],
    [/^(image|video)=(\d+):(\d+)$/, (match) => pickMedia(ctx, match)]
  ];
  for (const [pattern, handler] of routes) {
    const match = pattern.exec(address);
    if (match) return handler(match);
  }
  throw fail(INVALID, '未知地址，请使用 post、post-list、image、video 或 media-list 地址');
}
