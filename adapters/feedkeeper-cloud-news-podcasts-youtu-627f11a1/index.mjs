const ADAPTER_ID = 'feedkeeper-cloud-news-podcasts-youtu-627f11a1';

const AUTH_PATTERN = /(unauthori[sz]ed|forbidden|invalid[_\s-]?token|access[_\s-]?token|bearer|401|403)/i;
const NOT_FOUND_PATTERN = /(item_not_found|feed_not_found|not[_\s-]?found)/i;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function firstText(result) {
  const parts = result && Array.isArray(result.content) ? result.content : [];
  const part = parts.find((entry) => entry && typeof entry.text === 'string');
  return part ? part.text : '';
}

function parsePayload(result) {
  if (result && result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = firstText(result);
  if (!text) throw fail('OBJECT_UPSTREAM_ERROR', '上游返回空响应');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('OBJECT_UPSTREAM_ERROR', '上游返回了无法解析的 JSON');
  }
}

function classifyMessage(message) {
  if (NOT_FOUND_PATTERN.test(message)) return 'OBJECT_NOT_FOUND';
  if (AUTH_PATTERN.test(message)) return 'OBJECT_AUTH_REQUIRED';
  return 'OBJECT_UPSTREAM_ERROR';
}

async function callTool(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    const message = String((error && error.message) || error || '上游调用失败');
    throw fail(classifyMessage(message), message);
  }
  if (result && result.isError) {
    const message = firstText(result) || '上游工具返回错误';
    throw fail(classifyMessage(message), message);
  }
  return parsePayload(result);
}

function asRecord(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw fail('OBJECT_UPSTREAM_ERROR', '上游返回的对象格式不正确');
  }
  return value;
}

function checkIdentity(data, expected, kind) {
  const actual = Number(data.id ?? data.itemId ?? data.feedId);
  if (!Number.isSafeInteger(actual) || actual !== expected) {
    throw fail('OBJECT_NOT_FOUND', `上游未返回对应的 ${kind} 对象`);
  }
}

function mediaTypeOf(item) {
  const candidates = [item.enclosure_type, item.enclosureType, item.media && item.media.type, item.mediaType];
  const value = candidates.find((entry) => typeof entry === 'string');
  return value ? value.toLowerCase() : '';
}

function audioKindValues(item) {
  const feed = item.feed && typeof item.feed === 'object' ? item.feed : {};
  return [
    item.kind,
    item.type,
    item.feed_kind,
    item.feedKind,
    item.subscription_kind,
    item.subscriptionKind,
    feed.kind,
    feed.detected_kind,
    feed.detectedKind,
  ];
}

function hasAudioKind(item) {
  return audioKindValues(item).some((value) => typeof value === 'string' && /^(audio|podcast)$/i.test(value));
}

function hasAudioUrl(item) {
  const media = item.media && typeof item.media === 'object' ? item.media : {};
  const url = item.enclosure_url || item.enclosureUrl || media.url || '';
  return typeof url === 'string' && /\.(mp3|m4a|aac|ogg|oga|opus|wav)(\?|#|$)/i.test(url);
}

function isPodcastItem(item) {
  return mediaTypeOf(item).startsWith('audio/') || hasAudioKind(item) || hasAudioUrl(item);
}

function feedIdOf(item) {
  const raw = item.feed_id ?? item.feedId ?? item.subscriptionId ?? item.subscription_id;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function itemLinks(item) {
  const feedId = feedIdOf(item);
  if (!feedId) return null;
  const title = item.feed_title ?? item.subscriptionTitle ?? item.feedTitle ?? item.feed?.title;
  const link = { ref: `${ADAPTER_ID}@rss-feed=${feedId}` };
  if (typeof title === 'string' && title.trim()) link.text = `订阅源：${title.trim()}`;
  return { feed: link };
}

async function resolveFeed(feedId, ctx) {
  const data = asRecord(await callTool(ctx, 'get_feed', { feedId }));
  checkIdentity(data, feedId, 'rss-feed');
  return { type: 'rss-feed', data };
}

async function resolveItem(type, itemId, ctx) {
  const data = asRecord(await callTool(ctx, 'get_item', { itemId }));
  checkIdentity(data, itemId, type);
  const podcast = isPodcastItem(data);
  if (type === 'podcast' && !podcast) {
    throw fail('OBJECT_NOT_FOUND', '该条目不是音频播客，请使用 news 地址');
  }
  if (type === 'news' && podcast) {
    throw fail('OBJECT_NOT_FOUND', '该条目是音频播客，请使用 podcast 地址');
  }
  const links = itemLinks(data);
  return links ? { type, data, links } : { type, data };
}

export async function resolve(address, _options, ctx) {
  const match = /^(rss-feed|news|podcast)=(\d+)$/.exec(String(address || ''));
  if (!match) throw fail('OBJECT_INVALID_REF', '未知地址');
  const id = Number(match[2]);
  if (!Number.isSafeInteger(id) || id <= 0) throw fail('OBJECT_INVALID_REF', '对象 ID 无效');
  if (match[1] === 'rss-feed') return resolveFeed(id, ctx);
  return resolveItem(match[1], id, ctx);
}

function cleanLine(value, max = 200) {
  if (value == null) return '';
  return String(value).replace(/\s+/g, ' ').trim().slice(0, max);
}

function feedCandidateText(feed) {
  const title = cleanLine(feed.title ?? feed.label ?? feed.url, 160) || '(未命名订阅源)';
  const url = cleanLine(feed.url, 200);
  const description = cleanLine(feed.description, 160);
  return [title, url ? `<${url}>` : '', description].filter(Boolean).join(' — ');
}

function itemCandidateText(item) {
  const title = cleanLine(item.title, 160) || '(无标题)';
  const feed = cleanLine(item.feed_title ?? item.subscriptionTitle ?? item.feedTitle, 100);
  const date = cleanLine(item.published_at ?? item.publishedAt, 40);
  const snippet = cleanLine(item.content_snippet ?? item.snippet, 160);
  return [title, feed ? `来源：${feed}` : '', date, snippet].filter(Boolean).join(' — ');
}

function matchesFeed(feed, tokens) {
  const haystack = [feed.title, feed.label, feed.url, feed.site_url, feed.siteUrl, feed.description]
    .filter((value) => typeof value === 'string')
    .join(' ')
    .toLowerCase();
  return tokens.every((token) => haystack.includes(token));
}

async function searchFeeds(ctx, query, limit) {
  const data = await callTool(ctx, 'list_feeds', {});
  const feeds = Array.isArray(data && data.feeds) ? data.feeds : [];
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  const results = [];
  for (const feed of feeds) {
    if (results.length >= limit) break;
    const id = Number(feed && feed.id);
    if (!feed || !Number.isSafeInteger(id) || id <= 0) continue;
    if (!matchesFeed(feed, tokens)) continue;
    results.push({ ref: `${ADAPTER_ID}@rss-feed=${id}`, text: feedCandidateText(feed) });
  }
  return results;
}

async function searchItems(ctx, query, limit) {
  const data = await callTool(ctx, 'get_new_items', {
    search: query,
    limit,
    includeContent: false,
    snippetChars: 200,
  });
  const items = Array.isArray(data && data.items) ? data.items : [];
  const results = [];
  for (const item of items) {
    const id = Number(item && item.id);
    if (!Number.isSafeInteger(id) || id <= 0) continue;
    const type = isPodcastItem(item) ? 'podcast' : 'news';
    results.push({ ref: `${ADAPTER_ID}@${type}=${id}`, text: itemCandidateText(item) });
  }
  return results;
}

function clampRecall(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 20;
  return Math.max(1, Math.min(50, Math.floor(number)));
}

async function runSearch(query, options, ctx) {
  const started = Date.now();
  try {
    const q = cleanLine(query, 200);
    if (!q) throw fail('OBJECT_INVALID_REF', '查询不能为空');
    const total = clampRecall(options && options.recallLimit);
    const feedLimit = Math.min(5, total);
    const [feeds, items] = await Promise.all([
      searchFeeds(ctx, q, feedLimit),
      searchItems(ctx, q, total),
    ]);
    const results = [...feeds, ...items].slice(0, total);
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    const message = String((error && error.message) || error || '搜索失败');
    return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message } };
  }
}

export const engine = {
  id: 'gateway.search:feedkeeper',
  group: 'gateway.search',
  name: 'feedkeeper',
  displayName: 'FeedKeeper 未读文章与订阅源',
  capabilities: () => [
    { category: 'general', requiresQuery: true, examples: ['人工智能', 'podcast'] },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      return runSearch(query, options, ctx);
    },
  },
};
