const ADAPTER = 'china-news-feed-5b838b29';
const TOOLS = {
  news: 'get_china_news',
  hot: 'get_hot_lists',
  deletions: 'get_deletions'
};
const PLATFORMS = new Set(['weibo', 'baidu', 'zhihu', 'toutiao', 'bilibili', 'douyin', 'kuaishou']);
const SOURCE_TYPES = new Set([
  'State media',
  'Party-gov',
  'Commercial platform',
  'Overseas independent',
  'Dissident',
  'Censorship tracker'
]);
const LANGUAGES = new Set(['zh', 'en', 'both']);
const NEWS_KEYS = ['language', 'maxItems', 'query', 'sources', 'sourceTypes'];
const HOT_KEYS = ['platforms', 'maxRank', 'maxItems', 'language'];
const DELETION_KEYS = ['platforms', 'maxItems', 'highRank'];

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function refError(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function notFound(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_NOT_FOUND' });
}

function failure(message, code = 'OBJECT_UPSTREAM_ERROR') {
  const text = message || '上游读取失败';
  const auth = /APIFY_TOKEN|apify token|unauthorized|forbidden|HTTP 401|HTTP 403/i.test(text);
  return Object.assign(new Error(text), { code: auth ? 'OBJECT_AUTH_REQUIRED' : code });
}

function textContent(result) {
  const content = result?.content;
  if (!Array.isArray(content)) return '';
  const part = content.find(item => item?.type === 'text' && typeof item.text === 'string');
  return part?.text ?? '';
}

function parsePayload(result) {
  const sc = result?.structuredContent;
  if (isObject(sc) && Array.isArray(sc.rows)) return sc;
  const text = textContent(result);
  if (!text) throw failure('上游返回了空内容');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw failure('上游返回了无法解析的数据');
  }
  if (!isObject(data)) throw failure('上游返回了无法识别的数据');
  return data;
}

async function callTool(ctx, signal, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args, { signal });
  } catch (error) {
    throw failure(error?.message || '上游调用失败');
  }
  if (result?.isError) throw failure(textContent(result) || '上游返回错误');
  return parsePayload(result);
}

function rowsFrom(payload) {
  if (!isObject(payload) || !Array.isArray(payload.rows) || !payload.rows.every(isObject)) {
    throw failure('上游返回了无法识别的列表数据');
  }
  return payload.rows;
}

function assertKeys(sp, allowed) {
  for (const key of sp.keys()) {
    if (!allowed.includes(key)) throw refError(`不支持的参数：${key}`);
  }
}

function textParam(sp, name) {
  const value = sp.get(name);
  return value === null || value === '' ? undefined : value;
}

function intParam(sp, name, min, max, fallback) {
  const raw = sp.get(name);
  if (raw === null) return fallback;
  if (!/^(0|[1-9]\d*)$/.test(raw)) throw refError(`参数 ${name} 必须是非负整数`);
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw refError(`参数 ${name} 必须在 ${min} 到 ${max} 之间`);
  }
  return value;
}

function langParam(sp) {
  const value = sp.get('language');
  if (value === null) return 'both';
  if (!LANGUAGES.has(value)) throw refError('language 仅支持 zh、en 或 both');
  return value;
}

function stringListParam(sp, name) {
  const raw = sp.get(name);
  if (raw === null) return undefined;
  if (raw === '') return [];
  const parts = raw.split(',');
  if (parts.some(part => part === '')) throw refError(`参数 ${name} 含空项`);
  return parts;
}

function enumListParam(sp, name, allowed) {
  const parts = stringListParam(sp, name);
  if (parts === undefined) return undefined;
  for (const part of parts) {
    if (!allowed.has(part)) throw refError(`参数 ${name} 含不支持的值：${part}`);
  }
  return parts;
}

function parseNewsSp(sp) {
  assertKeys(sp, NEWS_KEYS);
  const args = {
    language: langParam(sp),
    maxItems: intParam(sp, 'maxItems', 1, 500, 50)
  };
  const query = textParam(sp, 'query');
  if (query !== undefined) args.query = query;
  const sources = stringListParam(sp, 'sources');
  if (sources !== undefined) args.sources = sources;
  const sourceTypes = enumListParam(sp, 'sourceTypes', SOURCE_TYPES);
  if (sourceTypes !== undefined) args.sourceTypes = sourceTypes;
  return args;
}

function parseHotArgs(sp) {
  assertKeys(sp, HOT_KEYS);
  const args = {
    maxRank: intParam(sp, 'maxRank', 5, 50, 50),
    maxItems: intParam(sp, 'maxItems', 1, 500, 50),
    language: langParam(sp)
  };
  const platforms = enumListParam(sp, 'platforms', PLATFORMS);
  if (platforms !== undefined) args.platforms = platforms;
  return args;
}

function parseDeletionArgs(sp) {
  assertKeys(sp, DELETION_KEYS);
  const args = {
    maxItems: intParam(sp, 'maxItems', 1, 500, 50)
  };
  const platforms = enumListParam(sp, 'platforms', PLATFORMS);
  if (platforms !== undefined) args.platforms = platforms;
  const highRank = intParam(sp, 'highRank', 3, 50, undefined);
  if (highRank !== undefined) args.highRank = highRank;
  return args;
}

function feedArgs(kind, qs) {
  const sp = new URLSearchParams(qs ?? '');
  if (kind === 'news') return parseNewsSp(sp);
  if (kind === 'hot') return parseHotArgs(sp);
  return parseDeletionArgs(sp);
}

async function resolveNews(index, qs, signal, ctx) {
  const args = parseNewsSp(new URLSearchParams(qs ?? ''));
  if (index >= args.maxItems) throw notFound('该位置的新闻不在请求范围内');
  const payload = await callTool(ctx, signal, TOOLS.news, args);
  const row = rowsFrom(payload)[index];
  if (!row) throw notFound('该位置的新闻不存在，列表可能已更新');
  return { type: 'news', data: row };
}

async function resolveFeed(kind, qs, signal, ctx) {
  const args = feedArgs(kind, qs);
  const payload = await callTool(ctx, signal, TOOLS[kind], args);
  rowsFrom(payload);
  return { type: 'feed', data: payload };
}

export async function resolve(address, { signal } = {}, ctx) {
  if (typeof address !== 'string') throw refError('地址必须是字符串');
  const feedMatch = /^feed=(news|hot|deletions)\?(.*)$/.exec(address);
  if (feedMatch) return resolveFeed(feedMatch[1], feedMatch[2], signal, ctx);
  const newsMatch = /^news=(0|[1-9]\d*)(?:\?(.*))?$/.exec(address);
  if (newsMatch) return resolveNews(Number(newsMatch[1]), newsMatch[2], signal, ctx);
  throw refError('未知地址；应使用 news=<位置> 或 feed=<news|hot|deletions>?...');
}

function clampRecall(value, fallback = 20) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(500, Math.floor(n)));
}

function makeNewsRef(index, args) {
  const sp = new URLSearchParams();
  if (args.language && args.language !== 'both') sp.set('language', args.language);
  if (args.maxItems !== 50) sp.set('maxItems', String(args.maxItems));
  if (args.query !== undefined) sp.set('query', args.query);
  if (Array.isArray(args.sources)) sp.set('sources', args.sources.join(','));
  if (Array.isArray(args.sourceTypes)) sp.set('sourceTypes', args.sourceTypes.join(','));
  const qs = sp.toString();
  return `${ADAPTER}@news=${index}${qs ? `?${qs}` : ''}`;
}

function newsText(row) {
  const title = [row.headline_en, row.headline_original]
    .filter(value => typeof value === 'string' && value.trim() !== '')
    .map(value => value.replace(/\s+/g, ' ').trim())
    .join(' / ');
  const parts = [row.source_name || row.source_id, title, row.published, row.url];
  const text = parts
    .filter(value => typeof value === 'string' && value.trim() !== '')
    .map(value => value.replace(/\s+/g, ' ').trim())
    .join(' | ');
  return text || '新闻条目';
}

async function searchNews(query, options, ctx) {
  const started = Date.now();
  const opts = options || {};
  const q = typeof query === 'string' ? query.trim() : '';
  if (!q) return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message: '查询词不能为空' } };
  const limit = clampRecall(opts.recallLimit);
  const args = { language: 'both', maxItems: 500, query: q };
  try {
    const payload = await callTool(ctx, opts.signal, TOOLS.news, args);
    const rows = rowsFrom(payload).slice(0, limit);
    const results = rows.map((row, index) => ({
      ref: makeNewsRef(index, args),
      text: newsText(row)
    }));
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: error?.message || '读取失败' }
    };
  }
}

export const engine = {
  id: 'gateway.search:china-news-feed-5b838b29',
  group: 'gateway.search',
  name: 'china-news-feed',
  displayName: '中国新闻',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['中国经济', '人工智能 产业', '外交']
  }],
  runtime: { kind: 'search', search: searchNews }
};
