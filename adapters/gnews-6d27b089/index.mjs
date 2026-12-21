const ADAPTER_ID = 'gnews-6d27b089';
const SOURCE_SEARCH = 'gnews_6d27b089_search';
const SOURCE_HEADLINES = 'gnews_6d27b089_top_headlines';

const NEWS_KEYS = new Set(['q', 'lang', 'country', 'in', 'max', 'page', 'date_from', 'date_to']);
const HEADLINE_KEYS = new Set(['category', 'country', 'lang', 'max']);
const SEARCH_FIELDS = new Set(['title', 'description', 'content']);
const CATEGORIES = new Set([
  'general', 'world', 'nation', 'business', 'technology',
  'entertainment', 'sports', 'science', 'health'
]);
const ARTICLE_FIELDS = ['description', 'content', 'image', 'publishedAt'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/;

function invalid(message = '地址格式无效') {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function upstream(message, code = 'OBJECT_UPSTREAM_ERROR') {
  return Object.assign(new Error(message), { code });
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function hasOwn(target, key) {
  return Object.prototype.hasOwnProperty.call(target, key);
}

function isAllowedParam(key, allowed, current) {
  return allowed.has(key) && !hasOwn(current, key);
}

function parseRef(type, address, allowed) {
  if (typeof address !== 'string') throw invalid();
  const prefix = `${type}=`;
  if (!address.startsWith(prefix)) throw invalid();
  const raw = address.slice(prefix.length);
  if (!raw) throw invalid();

  const params = new URLSearchParams(raw);
  const out = {};
  for (const [key, value] of params) {
    if (!isAllowedParam(key, allowed, out)) throw invalid(`地址包含不支持或重复的参数：${key}`);
    out[key] = value;
  }
  return out;
}

function requireText(value, name) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw invalid(`参数 ${name} 不能为空`);
  return text;
}

function addLocale(args, key, value) {
  if (!/^[a-zA-Z]{2}$/.test(value)) throw invalid(`${key} 必须是两位字母代码`);
  args[key] = value.toLowerCase();
}

function isLocaleKey(key) {
  return key === 'lang' || key === 'country';
}

function parsePositiveInt(value, min, max, name) {
  if (!/^\d+$/.test(value)) throw invalid(`${name} 必须是整数`);
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < min || number > max) {
    throw invalid(`${name} 超出允许范围`);
  }
  return number;
}

function parseDate(value, name) {
  if (!DATE_RE.test(value) || Number.isNaN(Date.parse(value))) {
    throw invalid(`${name} 必须是合法的 ISO 8601 日期或时间`);
  }
  return value;
}

function parseIn(value) {
  const fields = value.split(',').map((field) => field.trim()).filter(Boolean);
  if (!fields.length || fields.some((field) => !SEARCH_FIELDS.has(field))) {
    throw invalid('in 仅允许 title、description、content');
  }
  return Array.from(new Set(fields)).join(',');
}

function parseCategory(value) {
  const category = value.toLowerCase();
  if (!CATEGORIES.has(category)) throw invalid('未知的 category');
  return category;
}

const NEWS_OPTION_HANDLERS = {
  in: (value) => parseIn(value),
  max: (value) => parsePositiveInt(value, 1, 100, 'max'),
  page: (value) => parsePositiveInt(value, 1, Number.MAX_SAFE_INTEGER, 'page'),
  date_from: (value) => parseDate(value, 'date_from'),
  date_to: (value) => parseDate(value, 'date_to')
};

const HEADLINE_OPTION_HANDLERS = {
  category: (value) => parseCategory(value),
  max: (value) => parsePositiveInt(value, 1, 100, 'max')
};

function assertDateRange(args) {
  if (args.date_from && args.date_to && Date.parse(args.date_from) > Date.parse(args.date_to)) {
    throw invalid('date_from 不能晚于 date_to');
  }
}

function parseNews(address) {
  const params = parseRef('news', address, NEWS_KEYS);
  const args = { q: requireText(params.q, 'q') };
  for (const key of Object.keys(params)) {
    if (key === 'q') continue;
    if (isLocaleKey(key)) addLocale(args, key, params[key]);
    else args[key] = NEWS_OPTION_HANDLERS[key](params[key]);
  }
  assertDateRange(args);
  return args;
}

function parseHeadlines(address) {
  const params = parseRef('headlines', address, HEADLINE_KEYS);
  const args = {};
  for (const key of Object.keys(params)) {
    if (isLocaleKey(key)) addLocale(args, key, params[key]);
    else args[key] = HEADLINE_OPTION_HANDLERS[key](params[key]);
  }
  if (Object.keys(args).length === 0) throw invalid('headlines 至少需要一个查询参数');
  return args;
}

function isTextContent(entry) {
  return Boolean(entry) && entry.type === 'text' && typeof entry.text === 'string';
}

function firstText(content) {
  if (!Array.isArray(content)) return undefined;
  const item = content.find(isTextContent);
  return item ? item.text : undefined;
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw upstream('GNews 返回了无效 JSON');
  }
}

function isResultWrapper(value) {
  return isPlainObject(value) && !Array.isArray(value.articles) && hasOwn(value, 'result');
}

function unwrapResult(payload) {
  let current = payload;
  for (let depth = 0; depth < 3; depth += 1) {
    if (typeof current === 'string') {
      current = parseJson(current);
      continue;
    }
    if (isResultWrapper(current)) {
      current = current.result;
      continue;
    }
    break;
  }
  return current;
}

function payloadOf(result) {
  let payload = result.structuredContent;
  if (payload == null) {
    const text = firstText(result.content);
    if (text === undefined) throw upstream('GNews 响应没有可解析内容');
    payload = parseJson(text);
  }
  return unwrapResult(payload);
}

function errorText(value) {
  if (!value) return '未知错误';
  if (typeof value === 'string') return value;
  if (value instanceof Error) return value.message;
  if (Array.isArray(value.content)) return firstText(value.content) || '上游返回错误';
  if (typeof value.message === 'string') return value.message;
  return '上游返回错误';
}

function upstreamFrom(value) {
  const text = errorText(value);
  const auth = /401|403|api.?key|unauthori[sz]ed|forbidden|missing header/i.test(text);
  const code = auth ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR';
  const message = auth
    ? 'GNews 需要有效的 API Key（X-Api-Key）'
    : `GNews 读取失败：${text.slice(0, 300)}`;
  return upstream(message, code);
}

async function callUpstream(ctx, source, args) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    throw upstreamFrom(error);
  }
  if (!result || result.isError) throw upstreamFrom(result);
  return payloadOf(result);
}

function copyString(target, source, key) {
  if (typeof source[key] === 'string') target[key] = source[key];
}

function hasArticleCore(article) {
  return isPlainObject(article) &&
    typeof article.title === 'string' &&
    article.title.trim().length > 0 &&
    isHttpUrl(article.url);
}

function isHttpUrl(value) {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

function normalizeSource(source) {
  if (!isPlainObject(source)) return undefined;
  const out = {};
  copyString(out, source, 'name');
  copyString(out, source, 'url');
  return Object.keys(out).length ? out : undefined;
}

function normalizeArticle(article) {
  if (!hasArticleCore(article)) throw upstream('GNews 文章记录缺少有效标题或链接');
  const out = { title: article.title, url: article.url };
  for (const key of ARTICLE_FIELDS) copyString(out, article, key);
  const source = normalizeSource(article.source);
  if (source) out.source = source;
  return out;
}

function normalizeArticles(list) {
  if (!Array.isArray(list)) throw upstream('GNews 响应缺少 articles 数组');
  return list.map(normalizeArticle);
}

function buildData(kind, args, payload) {
  if (!isPlainObject(payload)) throw upstream('GNews 响应格式无效');
  const data = {
    kind,
    query: { ...args },
    articles: normalizeArticles(payload.articles)
  };
  if (typeof payload.totalArticles === 'number' && Number.isFinite(payload.totalArticles)) {
    data.totalArticles = payload.totalArticles;
  }
  return data;
}

async function resolveNews(address, ctx) {
  const args = parseNews(address);
  const payload = await callUpstream(ctx, SOURCE_SEARCH, args);
  return { type: 'news', data: buildData('search', args, payload) };
}

async function resolveHeadlines(address, ctx) {
  const args = parseHeadlines(address);
  const payload = await callUpstream(ctx, SOURCE_HEADLINES, args);
  return { type: 'headlines', data: buildData('top_headlines', args, payload) };
}

export async function resolve(address, options, ctx) {
  if (typeof address !== 'string') throw invalid();
  if (address.startsWith('news=')) return resolveNews(address, ctx);
  if (address.startsWith('headlines=')) return resolveHeadlines(address, ctx);
  throw invalid('未知的 GNews 对象');
}

function newsRef(args) {
  const params = new URLSearchParams();
  for (const key of ['q', 'lang', 'country', 'in', 'max', 'page', 'date_from', 'date_to']) {
    if (args[key] !== undefined) params.set(key, String(args[key]));
  }
  return `${ADAPTER_ID}@news=${params.toString()}`;
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function summarize(data) {
  const total = typeof data.totalArticles === 'number' ? data.totalArticles : data.articles.length;
  const head = `GNews 检索“${oneLine(data.query.q)}”：${total} 篇`;
  const lines = data.articles.slice(0, 3).map((article, index) => {
    const desc = article.description ? ` — ${oneLine(article.description).slice(0, 160)}` : '';
    return `${index + 1}. ${oneLine(article.title)}${desc}`;
  });
  return oneLine([head, ...lines].join('；')).slice(0, 1000);
}

function recallMax(recallLimit) {
  const number = Number(recallLimit);
  if (!Number.isFinite(number) || number < 1) return 5;
  return Math.min(Math.max(Math.trunc(number), 1), 100);
}

export const engine = {
  id: 'gateway.search:gnews-6d27b089',
  group: 'gateway.search',
  name: 'gnews-6d27b089',
  displayName: 'GNews 新闻',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['climate change', 'artificial intelligence']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = oneLine(query);
        if (!q) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'api', message: '搜索关键词不能为空' }
          };
        }
        const max = recallMax(options && options.recallLimit);
        const args = { q, max };
        const payload = await callUpstream(ctx, SOURCE_SEARCH, args);
        const data = buildData('search', args, payload);
        if (!data.articles.length) {
          return { ok: true, latencyMs: Date.now() - started, results: [] };
        }
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: [{ ref: newsRef(args), text: summarize(data) }]
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: errorText(error) }
        };
      }
    }
  }
};
