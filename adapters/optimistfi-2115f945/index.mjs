const TOOLS = Object.freeze({
  desk: 'get_perps_desk',
  market: 'get_perps_market',
  thesis: 'get_thesis'
});

function fail(message, code, cause) {
  const err = new Error(message);
  err.code = code;
  if (cause !== undefined) err.cause = cause;
  return err;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isContainer(value) {
  return value !== null && typeof value === 'object';
}

function upstreamMessage(result) {
  if (!result || !Array.isArray(result.content)) return '';
  const parts = [];
  for (const item of result.content) {
    if (item && item.type === 'text' && typeof item.text === 'string') {
      parts.push(item.text);
    }
  }
  return parts.join(' ').trim();
}

function decode(result) {
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = upstreamMessage(result);
  if (!text) throw fail('上游未返回可解析内容', 'OBJECT_UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch (cause) {
    throw fail('上游返回的文本不是 JSON', 'OBJECT_UPSTREAM_ERROR', cause);
  }
}

function errorCode(message) {
  return /401|403|unauthori[sz]ed|authentication|api[ _-]?key/i.test(message)
    ? 'OBJECT_AUTH_REQUIRED'
    : 'OBJECT_UPSTREAM_ERROR';
}

async function invoke(ctx, tool, args = {}) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (cause) {
    throw fail(`调用上游工具 ${tool} 失败`, 'OBJECT_UPSTREAM_ERROR', cause);
  }
  if (!result || result.isError) {
    const detail = upstreamMessage(result);
    const code = errorCode(detail);
    const message = detail
      ? `上游工具 ${tool} 返回错误：${detail}`
      : `上游工具 ${tool} 调用失败`;
    throw fail(message, code);
  }
  return decode(result);
}

function findNamedArray(data, names) {
  const holders = [data];
  if (isObject(data)) holders.push(data.data, data.result);
  for (const holder of holders) {
    if (!isObject(holder)) continue;
    for (const name of names) {
      if (Array.isArray(holder[name])) return holder[name];
    }
  }
  return null;
}

function walk(value, visit) {
  const stack = [value];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!isContainer(node)) continue;
    if (Array.isArray(node)) {
      stack.push(...node);
      continue;
    }
    visit(node);
    for (const child of Object.values(node)) {
      if (isContainer(child)) stack.push(child);
    }
  }
}

function slugify(value) {
  return String(value)
    .trim()
    .toLowerCase()
    .replace(/[?#].*$/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function storyToken(value) {
  const text = String(value).trim();
  const raw = /^https?:\/\//i.test(text)
    ? text.split('/').filter(Boolean).pop() || ''
    : text;
  return slugify(raw);
}

function storyNames(story) {
  const values = [story.slug, story.id, story.key, story.url, story.link, story.permalink];
  const names = [];
  for (const value of values) {
    if (typeof value !== 'string' && typeof value !== 'number') continue;
    const token = storyToken(value);
    if (token) names.push(token);
  }
  return names;
}

function looksLikeStory(value) {
  if (!isObject(value)) return false;
  return (
    typeof value.title === 'string' ||
    typeof value.headline === 'string' ||
    typeof value.name === 'string'
  );
}

async function resolveNews(raw, ctx) {
  const data = await invoke(ctx, TOOLS.desk, {});
  const stories = findNamedArray(data, ['stories', 'news', 'articles', 'posts', 'items']);
  if (!stories) throw fail('上游新闻响应中未找到报道列表', 'OBJECT_UPSTREAM_ERROR');
  if (stories.length === 0) throw fail('上游没有可用的报道', 'OBJECT_NOT_FOUND');

  if (raw.toLowerCase() === 'latest') {
    const latest = stories[0];
    if (!looksLikeStory(latest)) {
      throw fail('上游最新报道缺少标题字段', 'OBJECT_UPSTREAM_ERROR');
    }
    return { type: 'news', data: latest };
  }

  const key = storyToken(raw);
  const story = stories.find(
    (item) => isObject(item) && storyNames(item).includes(key)
  );
  if (!story) throw fail(`未找到报道 ${raw}`, 'OBJECT_NOT_FOUND');
  return { type: 'news', data: story };
}

function normalizeToken(value) {
  return String(value).trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function venueToken(value) {
  if (typeof value === 'string') return normalizeToken(value);
  if (!isObject(value)) return '';
  for (const key of ['id', 'slug', 'code', 'key', 'name']) {
    if (typeof value[key] === 'string') return normalizeToken(value[key]);
  }
  return '';
}

const VENUE_FIELDS = [
  'venue',
  'exchange',
  'platform',
  'dex',
  'venue_id',
  'venueId',
  'venue_slug',
  'venueSlug'
];

const VENUE_IDENTITY_FIELDS = [
  'id',
  'slug',
  'code',
  'key',
  'name',
  'title',
  'displayName',
  'display_name'
];

function marketVenue(node) {
  for (const key of VENUE_FIELDS) {
    if (node[key] === undefined) continue;
    const token = venueToken(node[key]);
    if (token) return token;
  }
  return '';
}

function objectHasVenue(item, wanted) {
  for (const key of VENUE_IDENTITY_FIELDS) {
    if (typeof item[key] === 'string' && normalizeToken(item[key]) === wanted) {
      return true;
    }
  }
  return false;
}

function findVenueMeta(data, wanted) {
  const items = findNamedArray(data, ['venues', 'exchanges', 'platforms', 'providers']);
  if (!items) return null;
  for (const item of items) {
    if (isObject(item) && objectHasVenue(item, wanted)) return item;
    if (typeof item === 'string' && normalizeToken(item) === wanted) return { id: item };
  }
  return null;
}

function collectVenueMarkets(data, wanted) {
  const found = [];
  walk(data, (node) => {
    if (marketVenue(node) === wanted) found.push(node);
  });
  return found;
}

async function resolveVenue(raw, ctx) {
  const wanted = normalizeToken(raw);
  const data = await invoke(ctx, TOOLS.market, {});
  const meta = findVenueMeta(data, wanted);
  const markets = collectVenueMarkets(data, wanted);
  if (!meta && markets.length === 0) {
    throw fail(`未找到交易场所 ${raw}`, 'OBJECT_NOT_FOUND');
  }

  const record = isObject(meta) ? { ...meta } : { id: wanted };
  if (markets.length > 0) record.markets = markets;
  return { type: 'venue', data: record };
}

async function resolveStock(raw, ctx) {
  const ticker = raw.toUpperCase();
  const data = await invoke(ctx, TOOLS.thesis, { ticker });
  if (!isObject(data)) {
    throw fail('上游股票研究响应格式异常', 'OBJECT_UPSTREAM_ERROR');
  }
  if (data.found === false || data.status === 'not_found') {
    throw fail(`未找到股票 ${ticker}`, 'OBJECT_NOT_FOUND');
  }
  if (data.error) {
    throw fail(`上游未能返回 ${ticker} 的研究：${String(data.error)}`, 'OBJECT_UPSTREAM_ERROR');
  }
  return { type: 'stock', data };
}

export async function resolve(address, _context, ctx) {
  const match = /^(news|venue|stock)=(.+)$/.exec(String(address));
  if (!match) throw fail('未知对象地址', 'OBJECT_INVALID_REF');
  const type = match[1];
  const raw = match[2];

  if (type === 'news') {
    if (!/^[A-Za-z0-9][A-Za-z0-9._~-]{0,199}$/.test(raw)) {
      throw fail('新闻地址格式无效', 'OBJECT_INVALID_REF');
    }
    return resolveNews(raw, ctx);
  }

  if (type === 'venue') {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(raw)) {
      throw fail('交易场所地址格式无效', 'OBJECT_INVALID_REF');
    }
    return resolveVenue(raw, ctx);
  }

  if (!/^[A-Za-z][A-Za-z0-9.-]{0,9}$/.test(raw)) {
    throw fail('股票代码格式无效', 'OBJECT_INVALID_REF');
  }
  return resolveStock(raw, ctx);
}
