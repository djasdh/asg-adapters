const ADAPTER = 'lion-reader-10a9cac3';
const DEFAULT_LIMIT = 50;
const MAX_SCAN_PAGES = 50;

const VIEW_REFS = {
  articles: 'article',
  subscriptions: 'feed',
  newsletters: 'newsletter',
  'rss-feeds': 'rss-feed',
};

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function isAuthMessage(message) {
  return /unauth|forbidden|401|403|token|oauth|credential|sign.?in/i.test(message);
}

function errorText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content
    .filter((item) => item && typeof item.text === 'string')
    .map((item) => item.text)
    .join(' ');
  return text || '上游工具返回错误';
}

function upstreamError(result) {
  const message = errorText(result);
  if (isAuthMessage(message)) return fail('OBJECT_AUTH_REQUIRED', message);
  if (/not.?found|不存在|no such/i.test(message)) return fail('OBJECT_NOT_FOUND', message);
  return fail('OBJECT_UPSTREAM', message);
}

function decodeContent(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const textItem =
    content.find((item) => item && item.type === 'text' && typeof item.text === 'string') ||
    content.find((item) => item && typeof item.text === 'string');
  if (!textItem) throw fail('OBJECT_UPSTREAM', '上游未返回可解析内容');
  try {
    return JSON.parse(textItem.text);
  } catch {
    throw fail('OBJECT_UPSTREAM', '上游返回内容不是 JSON');
  }
}

function payload(result) {
  if (!result) throw fail('OBJECT_UPSTREAM', '上游无响应');
  if (result.isError) throw upstreamError(result);
  const data = result.structuredContent ?? decodeContent(result);
  if (data == null) throw fail('OBJECT_UPSTREAM', '上游返回空数据');
  return data;
}

async function callTool(ctx, tool, args, signal) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args, { signal });
  } catch (error) {
    if (error?.code) throw error;
    const message = error?.message || String(error);
    if (isAuthMessage(message)) throw fail('OBJECT_AUTH_REQUIRED', message);
    throw fail('OBJECT_UPSTREAM', message);
  }
  return payload(result);
}

function asArray(data, keys) {
  if (Array.isArray(data)) return data;
  for (const key of keys) {
    if (Array.isArray(data?.[key])) return data[key];
  }
  return [];
}

function entriesOf(data) {
  return asArray(data, ['entries', 'items', 'results', 'articles']);
}

function subscriptionsOf(data) {
  return asArray(data, ['subscriptions', 'items', 'feeds']);
}

function nextCursor(data) {
  const cursor = data?.nextCursor ?? data?.next_cursor ?? data?.cursor ?? null;
  return typeof cursor === 'string' && cursor ? cursor : null;
}

function decodePart(value, label) {
  try {
    const decoded = decodeURIComponent(value);
    if (!decoded) throw new Error('empty');
    return decoded;
  } catch {
    throw fail('OBJECT_INVALID_REF', `${label} 地址无效`);
  }
}

function refValue(address, prefix) {
  const head = `${prefix}=`;
  if (!address.startsWith(head)) throw fail('OBJECT_INVALID_REF', '未知地址');
  return decodePart(address.slice(head.length), prefix);
}

function ensureEntry(entry) {
  if (!entry || typeof entry !== 'object' || typeof entry.id !== 'string' || !entry.id) {
    throw fail('OBJECT_UPSTREAM', '上游条目缺少 id');
  }
  return entry;
}

function joinText(parts) {
  return parts
    .filter((part) => typeof part === 'string' && part.trim())
    .map((part) => part.replace(/\s+/g, ' ').trim())
    .join(' — ');
}

function articleLinks(entry) {
  const links = {};
  if (typeof entry.subscriptionId === 'string' && entry.subscriptionId) {
    links.feed = {
      ref: `${ADAPTER}@feed=${encodeURIComponent(entry.subscriptionId)}`,
      text: entry.feedTitle || '所属订阅',
    };
  }
  return links;
}

async function resolveArticle(address, ctx, signal) {
  const id = refValue(address, 'article');
  const data = await callTool(ctx, 'lion_reader_get_entries', { ids: [id] }, signal);
  const entry = entriesOf(data).find((item) => item && item.id === id);
  if (!entry) throw fail('OBJECT_NOT_FOUND', '未找到指定文章');
  return { type: 'article', data: entry, links: articleLinks(entry) };
}

function subscriptionType(subscription) {
  return typeof subscription?.type === 'string' ? subscription.type.toLowerCase() : '';
}

function isNewsletter(subscription) {
  return ['email', 'newsletter'].includes(subscriptionType(subscription));
}

function isRssFeed(subscription) {
  return ['web', 'rss', 'rss-feed', 'feed', 'atom'].includes(subscriptionType(subscription));
}

async function findSubscription(id, ctx, signal) {
  let cursor = null;
  for (let page = 0; page < MAX_SCAN_PAGES; page += 1) {
    const args = { limit: 100 };
    if (cursor) args.cursor = cursor;
    const data = await callTool(ctx, 'lion_reader_list_subscriptions', args, signal);
    const found = subscriptionsOf(data).find((item) => item && item.id === id);
    if (found) return found;
    const next = nextCursor(data);
    if (!next || next === cursor) break;
    cursor = next;
  }
  throw fail('OBJECT_NOT_FOUND', '未找到指定订阅');
}

async function resolveSubscription(address, kind, ctx, signal) {
  const id = refValue(address, kind);
  const subscription = await findSubscription(id, ctx, signal);
  if (kind === 'newsletter' && !isNewsletter(subscription)) {
    throw fail('OBJECT_NOT_FOUND', '该订阅不是邮件通讯');
  }
  if (kind === 'rss-feed' && !isRssFeed(subscription)) {
    throw fail('OBJECT_NOT_FOUND', '该订阅不是 RSS/Atom 订阅');
  }
  return { type: kind, data: subscription };
}

function parseCollection(address) {
  if (!address.startsWith('collection=')) throw fail('OBJECT_INVALID_REF', '未知地址');
  const rest = address.slice('collection='.length);
  const index = rest.indexOf(':');
  const view = index === -1 ? rest : rest.slice(0, index);
  if (!Object.prototype.hasOwnProperty.call(VIEW_REFS, view)) {
    throw fail('OBJECT_INVALID_REF', '未知集合视图');
  }
  const cursor = index === -1 ? null : decodePart(rest.slice(index + 1), 'collection');
  return { view, cursor };
}

async function fetchCollectionPage(view, cursor, ctx, signal) {
  const args = { limit: DEFAULT_LIMIT };
  if (cursor) args.cursor = cursor;
  if (view === 'articles') {
    const data = await callTool(ctx, 'lion_reader_list_entries', args, signal);
    return { data, list: entriesOf(data) };
  }
  const data = await callTool(ctx, 'lion_reader_list_subscriptions', args, signal);
  return { data, list: subscriptionsOf(data) };
}

function filterSubscriptions(view, list) {
  const valid = list.filter((item) => item && typeof item.id === 'string');
  if (view === 'newsletters') return valid.filter(isNewsletter);
  if (view === 'rss-feeds') return valid.filter(isRssFeed);
  return valid;
}

function entryRef(entry) {
  const item = ensureEntry(entry);
  return {
    ref: `${ADAPTER}@article=${encodeURIComponent(item.id)}`,
    text: joinText([item.title, item.feedTitle || item.siteName, item.publishedAt]),
  };
}

function subscriptionRef(view, subscription) {
  if (!subscription || typeof subscription.id !== 'string') {
    throw fail('OBJECT_UPSTREAM', '上游订阅缺少 id');
  }
  return {
    ref: `${ADAPTER}@${VIEW_REFS[view]}=${encodeURIComponent(subscription.id)}`,
    text: joinText([subscription.title || subscription.originalTitle, subscription.url]),
  };
}

function collectionRefs(view, list) {
  if (view === 'articles') return list.map(entryRef);
  return filterSubscriptions(view, list).map((item) => subscriptionRef(view, item));
}

function nextLink(view, data) {
  const cursor = nextCursor(data);
  if (!cursor) return {};
  return {
    next: {
      ref: `${ADAPTER}@collection=${view}:${encodeURIComponent(cursor)}`,
    },
  };
}

async function resolveCollection(address, ctx, signal) {
  const { view, cursor } = parseCollection(address);
  const { data, list } = await fetchCollectionPage(view, cursor, ctx, signal);
  return {
    type: 'collection',
    data: { view, items: collectionRefs(view, list) },
    links: nextLink(view, data),
  };
}

export async function resolve(address, { signal } = {}, ctx) {
  if (typeof address !== 'string') throw fail('OBJECT_INVALID_REF', '地址无效');
  if (address.startsWith('article=')) return resolveArticle(address, ctx, signal);
  if (address.startsWith('collection=')) return resolveCollection(address, ctx, signal);
  if (address.startsWith('feed=')) return resolveSubscription(address, 'feed', ctx, signal);
  if (address.startsWith('newsletter=')) {
    return resolveSubscription(address, 'newsletter', ctx, signal);
  }
  if (address.startsWith('rss-feed=')) {
    return resolveSubscription(address, 'rss-feed', ctx, signal);
  }
  throw fail('OBJECT_INVALID_REF', '未知地址');
}

function searchResults(data, limit) {
  return entriesOf(data)
    .slice(0, limit)
    .map((entry) => {
      const item = ensureEntry(entry);
      return {
        ref: `${ADAPTER}@article=${encodeURIComponent(item.id)}`,
        text: joinText([
          item.title,
          item.feedTitle || item.siteName,
          item.summary || item.author,
        ]),
      };
    });
}

export const engine = {
  id: 'gateway.search:lion-reader-10a9cac3',
  group: 'gateway.search',
  name: 'lion-reader-10a9cac3',
  displayName: 'Lion Reader',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['AI news', 'Rust async', 'newsletter'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options = {}, ctx) {
      const started = Date.now();
      try {
        const text = typeof query === 'string' ? query.trim() : '';
        if (!text) {
          return { ok: true, latencyMs: Date.now() - started, results: [] };
        }
        const recall = Number(options.recallLimit) || 20;
        const limit = Math.min(Math.max(recall, 1), 50);
        const data = await callTool(
          ctx,
          'lion_reader_search_entries',
          { query: text, limit },
          options.signal
        );
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: searchResults(data, limit),
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || '搜索失败' },
        };
      }
    },
  },
};
