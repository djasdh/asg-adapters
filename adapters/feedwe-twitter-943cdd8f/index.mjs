const ADAPTER_ID = 'feedwe-twitter-943cdd8f';

const SOURCES = {
  listSources: 'feedwe_twitter_943cdd8f_list_sources',
  latest: 'feedwe_twitter_943cdd8f_get_latest_contents',
  search: 'feedwe_twitter_943cdd8f_search_contents',
  article: 'feedwe_twitter_943cdd8f_get_wechat_article_detail',
};

const FEED_KEYS = new Set([
  'platform',
  'group',
  'sourceId',
  'sourceName',
  'q',
  'since',
  'hours',
  'cursor',
]);

const FEED_ORDER = [
  'platform',
  'group',
  'sourceId',
  'sourceName',
  'q',
  'since',
  'hours',
  'cursor',
];

const SOURCE_PATHS = [
  'sources',
  'data.sources',
  'items',
  'data.items',
  'accounts',
  'data.accounts',
  'list',
  'data.list',
  'results',
  'data.results',
  'data',
];

const CONTENT_PATHS = [
  'contents',
  'data.contents',
  'items',
  'data.items',
  'articles',
  'data.articles',
  'results',
  'data.results',
  'list',
  'data.list',
  'result.contents',
  'result.items',
  'result.results',
  'result.articles',
  'result.list',
  'data',
];

const CHANNEL_ID_KEYS = [
  'sourceId',
  'source_id',
  'sourceID',
  'id',
  'sid',
  'accountId',
  'account_id',
  'uid',
];

const CONTENT_SOURCE_KEYS = [
  'sourceId',
  'source_id',
  'sourceID',
  'accountId',
  'account_id',
  'feedId',
  'feed_id',
  'authorId',
  'author_id',
];

const CONTENT_ID_KEYS = [
  'id',
  'contentId',
  'content_id',
  'articleId',
  'article_id',
  'aid',
  'uuid',
];

const TITLE_KEYS = ['title', 'name', 'headline'];
const SNIPPET_KEYS = ['summary', 'digest', 'description', 'excerpt', 'abstract', 'content', 'text', 'body'];
const SOURCE_NAME_KEYS = ['sourceName', 'source_name', 'accountName', 'author', 'nickname'];
const PLATFORM_KEYS = ['platform', 'sourcePlatform', 'platformName'];
const ARTICLE_MARKERS = ['title', 'content', 'html', 'text', 'id'];
const NEXT_CURSOR_PATHS = [
  'nextCursor',
  'next_cursor',
  'pagination.nextCursor',
  'pagination.next_cursor',
  'meta.nextCursor',
  'meta.next_cursor',
  'data.nextCursor',
  'data.next_cursor',
  'data.pagination.nextCursor',
  'data.pagination.next_cursor',
];

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function contentText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function codeFor(message) {
  if (/api[\s_-]?key|unauthor|forbidden|401|403|trial|expired|密钥|授权|试用/i.test(message)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/not[\s_-]?found|no such|does not exist|不存在|未找到/i.test(message)) {
    return 'OBJECT_NOT_FOUND';
  }
  return 'OBJECT_UPSTREAM';
}

function parseToolResult(result) {
  if (result?.isError) {
    const message = contentText(result) || '上游工具返回错误';
    fail(codeFor(message), message);
  }
  if (result?.structuredContent !== undefined && result?.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = contentText(result);
  if (!text) fail('OBJECT_UPSTREAM', '上游返回了空响应');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function assertOk(root) {
  if (!root || typeof root !== 'object' || Array.isArray(root)) return;
  if (root.success !== false && root.ok !== false && !root.error) return;
  let message = '上游返回失败';
  if (typeof root.error === 'string') message = root.error;
  else if (typeof root.error?.message === 'string') message = root.error.message;
  else if (typeof root.message === 'string') message = root.message;
  fail(codeFor(message), message);
}

function valueAt(root, path) {
  let current = root;
  for (const key of path.split('.')) {
    if (current === null || current === undefined) return undefined;
    current = current[key];
  }
  return current;
}

function arrayAt(root, paths) {
  if (Array.isArray(root)) return root;
  for (const path of paths) {
    const value = valueAt(root, path);
    if (Array.isArray(value)) return value;
  }
  return null;
}

function firstString(object, keys) {
  if (!object || typeof object !== 'object') return '';
  for (const key of keys) {
    const value = object[key];
    if ((typeof value === 'string' || typeof value === 'number') && String(value).trim()) {
      return String(value).trim();
    }
  }
  return '';
}

function channelIdOf(item) {
  return firstString(item, CHANNEL_ID_KEYS);
}

function decodePart(value) {
  try {
    const decoded = decodeURIComponent(value);
    if (!decoded) fail('OBJECT_INVALID_REF', '地址缺少标识');
    return decoded;
  } catch (error) {
    if (error?.code) throw error;
    fail('OBJECT_INVALID_REF', '地址编码无效');
  }
}

function splitAddress(address) {
  const equalIndex = typeof address === 'string' ? address.indexOf('=') : -1;
  if (equalIndex <= 0 || equalIndex === address.length - 1) {
    fail('OBJECT_INVALID_REF', '无法识别的地址');
  }
  return {
    kind: address.slice(0, equalIndex),
    value: address.slice(equalIndex + 1),
  };
}

function channelRef(id) {
  return `${ADAPTER_ID}@channel=${encodeURIComponent(id)}`;
}

function videoRef(id) {
  return `${ADAPTER_ID}@video=${encodeURIComponent(id)}`;
}

function feedRef(params) {
  const searchParams = new URLSearchParams();
  for (const key of FEED_ORDER) {
    const value = params[key];
    if (value !== undefined && value !== null && value !== '') {
      searchParams.set(key, String(value));
    }
  }
  const query = searchParams.toString();
  return `${ADAPTER_ID}@feed=latest${query ? `?${query}` : ''}`;
}

function setFeedParam(params, key, rawValue) {
  if (!FEED_KEYS.has(key) || rawValue === '') {
    fail('OBJECT_INVALID_REF', '最新内容流地址包含不支持的参数');
  }
  if (key !== 'hours') {
    params[key] = rawValue;
    return;
  }
  const hours = Number(rawValue);
  if (!Number.isFinite(hours) || hours <= 0) {
    fail('OBJECT_INVALID_REF', 'hours 必须为正数');
  }
  params.hours = hours;
}

function parseFeedValue(value) {
  if (value === 'latest') return {};
  if (!value.startsWith('latest?')) {
    fail('OBJECT_INVALID_REF', '最新内容流地址应为 latest 或 latest?...');
  }
  const params = {};
  for (const [key, rawValue] of new URLSearchParams(value.slice('latest?'.length))) {
    setFeedParam(params, key, rawValue);
  }
  return params;
}

function nextCursor(root) {
  for (const path of NEXT_CURSOR_PATHS) {
    const value = valueAt(root, path);
    if ((typeof value === 'string' || typeof value === 'number') && String(value).trim()) {
      return String(value).trim();
    }
  }
  return '';
}

function isArticleLike(item) {
  return Boolean(item) && typeof item === 'object' && !Array.isArray(item)
    && ARTICLE_MARKERS.some((key) => item[key]);
}

function firstCandidate(candidates) {
  for (const candidate of candidates) {
    const item = Array.isArray(candidate) ? candidate[0] : candidate;
    if (isArticleLike(item)) return item;
  }
  return null;
}

function articleFrom(root) {
  if (Array.isArray(root)) return root[0] ?? null;
  if (!root || typeof root !== 'object') return null;
  return firstCandidate([
    root.article,
    root.articles,
    root.data?.article,
    root.data?.articles,
    root.data?.result,
    root.data,
    root.result,
    root,
  ]);
}

async function loadChannel(value, ctx) {
  const id = decodePart(value);
  const root = parseToolResult(await ctx.mcp.call(SOURCES.listSources, {}));
  assertOk(root);
  const items = arrayAt(root, SOURCE_PATHS);
  if (!items) fail('OBJECT_UPSTREAM', '监控源列表响应格式无法识别');
  const source = items.find((item) => item && channelIdOf(item) === id);
  if (!source) fail('OBJECT_NOT_FOUND', '未找到该监控源');
  const sourceId = firstString(source, ['sourceId', 'source_id', 'sourceID']);
  const result = { type: 'channel', data: source };
  if (sourceId) {
    result.links = {
      feed: {
        ref: feedRef({ sourceId }),
        text: '该监控源的最新内容',
      },
    };
  }
  return result;
}

async function loadVideo(value, ctx) {
  const id = decodePart(value);
  const root = parseToolResult(await ctx.mcp.call(SOURCES.article, { id }));
  assertOk(root);
  const article = articleFrom(root);
  if (!article) fail('OBJECT_NOT_FOUND', '未找到该微信文章');
  return { type: 'video', data: article };
}

async function loadFeed(value, ctx) {
  const params = parseFeedValue(value);
  const root = parseToolResult(await ctx.mcp.call(SOURCES.latest, params));
  assertOk(root);
  const items = arrayAt(root, CONTENT_PATHS);
  if (!items) fail('OBJECT_UPSTREAM', '最新内容流响应格式无法识别');
  const data = Array.isArray(root) ? { items } : { ...root, items };
  const next = nextCursor(root);
  const links = {};
  if (next && next !== String(params.cursor ?? '')) {
    links.next = {
      ref: feedRef({ ...params, cursor: next }),
      text: '下一页',
    };
  }
  return { type: 'feed', data, links };
}

function platformOf(item) {
  return firstString(item, PLATFORM_KEYS).toLowerCase();
}

function videoIdFor(item) {
  if (!/wechat|weixin|公众号|微信/.test(platformOf(item))) return '';
  return firstString(item, CONTENT_ID_KEYS);
}

function refForItem(item) {
  const articleId = videoIdFor(item);
  if (articleId) return videoRef(articleId);
  const sourceId = firstString(item, CONTENT_SOURCE_KEYS);
  if (sourceId) return channelRef(sourceId);
  return '';
}

function sanitize(text) {
  return text.replace(/\s+/g, ' ').trim();
}

function buildParts(title, snippet, source, platform) {
  const parts = [title || snippet];
  if (source) parts.push(`来源:${source}`);
  if (platform) parts.push(`平台:${platform}`);
  if (title && snippet) parts.push(snippet);
  return parts;
}

function searchText(item) {
  const title = firstString(item, TITLE_KEYS);
  const snippet = firstString(item, SNIPPET_KEYS);
  if (!title && !snippet) return '';
  const source = firstString(item, SOURCE_NAME_KEYS);
  const platform = firstString(item, PLATFORM_KEYS);
  return sanitize(buildParts(title, snippet, source, platform).join(' | ')).slice(0, 800);
}

function toSearchResult(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  const ref = refForItem(item);
  const text = searchText(item);
  if (!ref || !text) return null;
  return { ref, text };
}

function collectResults(items, limit) {
  const picked = [];
  for (const item of items) {
    const result = toSearchResult(item);
    if (!result) continue;
    picked.push(result);
    if (limit && picked.length >= limit) break;
  }
  return picked;
}

function recallLimit(options) {
  const value = Number(options?.recallLimit);
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

export async function resolve(address, _options, ctx) {
  const { kind, value } = splitAddress(address);
  if (kind === 'channel') return loadChannel(value, ctx);
  if (kind === 'video') return loadVideo(value, ctx);
  if (kind === 'feed') return loadFeed(value, ctx);
  fail('OBJECT_INVALID_REF', '未知的对象类型');
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'FeedWe 全网内容搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['人工智能 最新动态', '大模型 发布'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      try {
        const keyword = typeof query === 'string' ? query.trim() : '';
        if (!keyword) return { ok: true, latencyMs: Date.now() - startedAt, results: [] };
        const root = parseToolResult(await ctx.mcp.call(SOURCES.search, { q: keyword }));
        assertOk(root);
        const items = arrayAt(root, CONTENT_PATHS);
        if (!items) fail('OBJECT_UPSTREAM', '搜索响应格式无法识别');
        const results = collectResults(items, recallLimit(options));
        return { ok: true, latencyMs: Date.now() - startedAt, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: { kind: 'api', message: error?.message || '搜索失败' },
        };
      }
    },
  },
};
