const ADAPTER = 'gta6-times-cb04f7ed';
const SRC_NEWS = 'gta6times_cb04_latest_news';
const SRC_MARKETS = 'gta6times_cb04_list_markets';
const SRC_PRICE = 'gta6times_cb04_get_price';

const NEWS_LIST_KEYS = ['stories', 'items', 'news', 'articles', 'results', 'data'];
const MARKET_LIST_KEYS = ['markets', 'items', 'countries', 'results', 'data'];
const TITLE_KEYS = ['title', 'headline', 'name'];
const URL_KEYS = ['url', 'link', 'href', 'path', 'permalink'];
const ID_KEYS = ['id', 'slug', 'storyId', 'story_id'];
const SUMMARY_KEYS = ['summary', 'excerpt', 'description', 'deck'];
const SOURCE_KEYS = ['source', 'publisher', 'outlet'];
const LABEL_KEYS = ['label', 'labels', 'category', 'status', 'kind'];
const MARKET_NAME_KEYS = ['country', 'name', 'countryName', 'country_name', 'market', 'code', 'iso2', 'id'];
const MARKET_MATCH_KEYS = ['code', 'countryCode', 'country_code', 'iso2', 'iso', 'isoCode', 'iso_code', 'id', 'slug', 'country', 'name', 'countryName'];

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  throw error;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function contentText(result) {
  if (!Array.isArray(result.content)) return undefined;
  for (const part of result.content) {
    if (part && part.type === 'text' && typeof part.text === 'string') return part.text;
  }
  return undefined;
}

function decodeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    fail('上游返回的不是 JSON 文本', 'OBJECT_UPSTREAM_ERROR');
  }
}

function failUpstream(result) {
  const detail = oneLine(contentText(result) ?? '上游工具返回错误');
  const auth = /unauthori[sz]ed|forbidden|\b401\b|\b403\b/i.test(detail);
  fail(`上游读取失败：${detail.slice(0, 300)}`, auth ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR');
}

function readJson(result) {
  if (!result || typeof result !== 'object') fail('上游未返回结果', 'OBJECT_UPSTREAM_ERROR');
  if (result.isError) failUpstream(result);
  if (isObject(result.structuredContent)) return result.structuredContent;
  const text = contentText(result);
  if (text === undefined) fail('上游结果缺少结构化内容', 'OBJECT_UPSTREAM_ERROR');
  return decodeJson(text);
}

function arrayField(object, keys) {
  for (const key of keys) {
    if (Array.isArray(object?.[key])) return object[key];
  }
  return null;
}

function listFrom(value, keys) {
  if (Array.isArray(value)) return value;
  if (!isObject(value)) return [];
  const direct = arrayField(value, keys);
  if (direct) return direct;
  for (const key of ['data', 'result']) {
    if (isObject(value[key])) {
      const nested = arrayField(value[key], keys);
      if (nested) return nested;
    }
  }
  return [];
}

function pickString(object, keys) {
  if (!isObject(object)) return '';
  for (const key of keys) {
    const value = object[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function itemText(value) {
  if (typeof value === 'string') return value.trim();
  return pickString(value, ['name', 'title', 'label']);
}

function pickText(object, keys) {
  const direct = pickString(object, keys);
  if (direct) return direct;
  for (const key of keys) {
    const value = object[key];
    if (Array.isArray(value)) {
      const parts = value.map(itemText).filter(Boolean);
      if (parts.length) return parts.join(', ');
    }
  }
  return '';
}

function slugify(value) {
  return String(value ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function urlKey(url) {
  if (!url) return '';
  const clean = url.split(/[?#]/)[0].replace(/\/+$/, '');
  let segment = clean.slice(clean.lastIndexOf('/') + 1);
  try {
    segment = decodeURIComponent(segment);
  } catch {
    // 保留原始路径片段
  }
  return slugify(segment);
}

function storyKey(story) {
  const fromUrl = urlKey(pickString(story, URL_KEYS));
  if (fromUrl) return fromUrl;
  const ident = pickString(story, ID_KEYS);
  if (ident) return slugify(ident) || encodeURIComponent(ident);
  return slugify(pickString(story, TITLE_KEYS));
}

function storyTitle(story) {
  return oneLine(pickText(story, TITLE_KEYS));
}

function storyText(story) {
  const parts = [
    storyTitle(story),
    pickText(story, SUMMARY_KEYS),
    pickText(story, SOURCE_KEYS),
    pickText(story, LABEL_KEYS)
  ].map(oneLine).filter(Boolean);
  return parts.join(' · ');
}

function storyRef(key, title) {
  return {
    ref: `${ADAPTER}@news=${encodeURIComponent(key)}`,
    text: oneLine(title).slice(0, 200)
  };
}

async function latestStories(ctx) {
  const raw = readJson(await ctx.mcp.call(SRC_NEWS, {}));
  return listFrom(raw, NEWS_LIST_KEYS).filter(isObject);
}

async function marketList(ctx) {
  const raw = readJson(await ctx.mcp.call(SRC_MARKETS, {}));
  return listFrom(raw, MARKET_LIST_KEYS).filter(isObject);
}

async function resolveNews(addressId, ctx) {
  const stories = await latestStories(ctx);
  const wanted = addressId.toLowerCase();
  const story = wanted === 'latest'
    ? stories[0]
    : stories.find((item) => storyKey(item).toLowerCase() === wanted);
  if (!story) fail('未找到该 GTA6 Times 报道', 'OBJECT_NOT_FOUND');
  return {type: 'news', data: {...story}};
}

async function resolveFeed(ctx) {
  const stories = await latestStories(ctx);
  const items = [];
  for (const story of stories) {
    const key = storyKey(story);
    if (!key) continue;
    items.push(storyRef(key, storyTitle(story)));
  }
  return {type: 'news_feed', data: {items}};
}

function marketMatches(market, code) {
  const target = code.toLowerCase();
  for (const key of MARKET_MATCH_KEYS) {
    const value = market[key];
    if (typeof value === 'string' && value.trim().toLowerCase() === target) return true;
  }
  return false;
}

async function resolvePrice(rawCode, ctx) {
  const code = safeDecode(rawCode).trim();
  if (!/^[A-Za-z]{2}$/.test(code)) {
    fail('价格地址需使用两位国家代码，例如 US', 'OBJECT_INVALID_REF');
  }
  const markets = await marketList(ctx);
  const market = markets.find((item) => marketMatches(item, code));
  if (!market) fail('该国家或市场未被 GTA6 Times 跟踪', 'OBJECT_NOT_FOUND');
  const country = pickString(market, MARKET_NAME_KEYS) || code;
  const data = readJson(await ctx.mcp.call(SRC_PRICE, {country}));
  if (!isObject(data)) fail('上游价格结果格式异常', 'OBJECT_UPSTREAM_ERROR');
  return {type: 'price', data};
}

export async function resolve(address, _options, ctx) {
  const raw = String(address ?? '');
  const at = raw.indexOf('=');
  if (at <= 0) fail('地址格式应为 类型=标识', 'OBJECT_INVALID_REF');
  const type = raw.slice(0, at);
  const id = raw.slice(at + 1);
  if (!id) fail('地址缺少标识', 'OBJECT_INVALID_REF');
  if (type === 'news') return resolveNews(safeDecode(id), ctx);
  if (type === 'news_feed') {
    if (id === 'latest') return resolveFeed(ctx);
    fail('news_feed 只支持 latest', 'OBJECT_INVALID_REF');
  }
  if (type === 'price') return resolvePrice(id, ctx);
  fail(`未知对象类型：${type}`, 'OBJECT_INVALID_REF');
}

function clampLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 1) return 10;
  return Math.min(Math.floor(number), 20);
}

function queryTokens(query) {
  return oneLine(query)
    .toLowerCase()
    .split(/[^a-z0-9\u4e00-\u9fff]+/)
    .filter(Boolean);
}

function collectResults(stories, tokens, limit) {
  const results = [];
  for (const story of stories) {
    if (results.length >= limit) break;
    const key = storyKey(story);
    if (!key) continue;
    const text = storyText(story);
    const haystack = text.toLowerCase();
    if (!tokens.every((token) => haystack.includes(token))) continue;
    const label = storyTitle(story) || text;
    const record = storyRef(key, label);
    results.push({
      ref: record.ref,
      text: oneLine(`${record.text} ${text}`).slice(0, 280)
    });
  }
  return results;
}

async function search(query, options, ctx) {
  const started = Date.now();
  try {
    const tokens = queryTokens(query);
    const stories = tokens.length ? await latestStories(ctx) : [];
    const results = collectResults(stories, tokens, clampLimit(options?.recallLimit));
    return {ok: true, latencyMs: Date.now() - started, results};
  } catch (error) {
    const message = oneLine(error?.message || '搜索失败').slice(0, 300);
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: {kind: 'api', message}
    };
  }
}

export const engine = {
  id: 'gateway.search:gta6-times-cb04f7ed',
  group: 'gateway.search',
  name: 'gta6times_news',
  displayName: 'GTA6 Times 最新报道',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['GTA 6 预告片', 'GTA 6 发售日期']
  }],
  runtime: {kind: 'search', search}
};
