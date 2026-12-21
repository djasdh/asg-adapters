const ADAPTER = 'gouda-studios-agent-bb5d583a';
const TREND_RANGES = new Set([
  'now 1-H', 'now 4-H', 'now 1-d', 'now 7-d',
  'today 1-m', 'today 3-m', 'today 12-m', 'today 5-y', 'all'
]);

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  throw error;
}

function resultText(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  return parts
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join('\n')
    .trim();
}

function authLike(message) {
  return /\b(401|403|token|oauth|authorization|authenticate|unauthori[sz]ed|forbidden)\b/i.test(String(message));
}

function parsePayload(result) {
  if (result?.isError) {
    const text = resultText(result) || '上游工具返回错误';
    if (authLike(text)) fail(`需要有效的 Apify 授权：${text}`, 'OBJECT_AUTH_REQUIRED');
    fail(`上游工具返回错误：${text}`);
  }
  if (result?.structuredContent !== undefined) return result.structuredContent;
  const text = resultText(result);
  if (!text) fail('上游返回空响应');
  try {
    return JSON.parse(text);
  } catch {
    fail('上游返回内容不是 JSON');
  }
}

function toRows(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === 'object') {
    for (const key of ['items', 'data', 'results', 'result']) {
      if (Array.isArray(payload[key])) return payload[key];
    }
    return [payload];
  }
  fail('上游响应无法解析为记录');
}

async function callRows(ctx, source, args) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    const message = String(error?.message || error);
    if (authLike(message)) fail(`需要有效的 Apify 授权：${message}`, 'OBJECT_AUTH_REQUIRED');
    fail(`调用上游失败：${message}`);
  }
  return toRows(parsePayload(result));
}

function normalizeSite(raw) {
  const value = String(raw || '').trim();
  if (!value) fail('缺少网站地址', 'OBJECT_INVALID_REF');
  const candidate = /^https?:\/\//i.test(value) ? value : `https://${value}`;
  let url;
  try {
    url = new URL(candidate);
  } catch {
    fail('网站地址格式无效', 'OBJECT_INVALID_REF');
  }
  if (!url.hostname || !url.hostname.includes('.')) fail('网站域名无效', 'OBJECT_INVALID_REF');
  return url.href;
}

async function resolveContact(rawSite, ctx) {
  const siteUrl = normalizeSite(rawSite);
  const rows = await callRows(ctx, 'gouda_contact', {
    startUrls: [siteUrl],
    maxPagesPerSite: 3,
    defaultCountry: 'US',
    checkMx: false,
    respectRobotsTxt: true
  });
  const row = rows.find((item) => item && typeof item === 'object') || null;
  if (!row) fail('未返回联系信息', 'OBJECT_NOT_FOUND');
  if (row.status === 'failed') fail(`网站无法读取：${row.error || '未知原因'}`, 'OBJECT_NOT_FOUND');
  return { type: 'contact', data: row };
}

function queryFrom(address, prefix) {
  if (!address.startsWith(prefix)) fail('未知地址', 'OBJECT_INVALID_REF');
  return new URLSearchParams(address.slice(prefix.length));
}

function enumParam(query, key, allowed, fallback) {
  const value = query.get(key) || fallback;
  if (!allowed.includes(value)) fail(`参数无效：${key}`, 'OBJECT_INVALID_REF');
  return value;
}

function codeParam(query, key, fallback, pattern) {
  const value = (query.get(key) || fallback).toLowerCase();
  if (!pattern.test(value)) fail(`参数无效：${key}`, 'OBJECT_INVALID_REF');
  return value;
}

function intParam(query, key, fallback, min, max) {
  const raw = query.get(key);
  const value = raw === null ? fallback : Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) fail(`参数无效：${key}`, 'OBJECT_INVALID_REF');
  return value;
}

function parseReview(address) {
  const query = queryFrom(address, 'review=');
  const app = (query.get('app') || '').trim();
  if (!app) fail('缺少 app', 'OBJECT_INVALID_REF');
  return {
    app,
    store: enumParam(query, 'store', ['both', 'appStore', 'googlePlay'], 'both'),
    country: codeParam(query, 'country', 'us', /^[a-z]{2}$/),
    language: codeParam(query, 'language', 'en', /^[a-z]{2}$/),
    sort: enumParam(query, 'sort', ['newest', 'mostRelevant'], 'newest'),
    limit: intParam(query, 'limit', 50, 1, 500)
  };
}

async function resolveReview(address, ctx) {
  const options = parseReview(address);
  const items = await callRows(ctx, 'gouda_review', {
    apps: [options.app],
    stores: options.store,
    maxReviewsPerStore: options.limit,
    sort: options.sort,
    country: options.country,
    language: options.language,
    includeSummary: false
  });
  if (!items.length) fail('未找到应用评价', 'OBJECT_NOT_FOUND');
  return { type: 'review', data: { ...options, items } };
}

function parseVideoId(address) {
  const match = /^transcript=([A-Za-z0-9_-]{11})$/.exec(address);
  if (!match) fail('视频 ID 必须为 11 位 YouTube ID', 'OBJECT_INVALID_REF');
  return match[1];
}

async function resolveTranscript(address, ctx) {
  const videoId = parseVideoId(address);
  const rows = await callRows(ctx, 'gouda_transcript', {
    videos: [videoId],
    languages: ['en'],
    preferManual: true,
    includeSegments: true,
    includeSrt: false,
    maxVideos: 1
  });
  const row = rows.find((item) => item && item.videoId === videoId)
    || rows.find((item) => item && typeof item === 'object')
    || null;
  if (!row) fail('未返回字幕记录', 'OBJECT_NOT_FOUND');
  if (row.status === 'error') {
    const message = String(row.error || '无法读取字幕');
    if (/NoTranscript|TranscriptsDisabled|Unavailable|InvalidVideo|AgeRestricted/i.test(message)) {
      fail(message, 'OBJECT_NOT_FOUND');
    }
    fail(message);
  }
  return { type: 'transcript', data: row };
}

function parseTrend(address) {
  const query = queryFrom(address, 'trend=');
  const term = (query.get('term') || '').trim();
  if (!term) fail('缺少 term', 'OBJECT_INVALID_REF');
  const geo = (query.get('geo') || 'US').toUpperCase();
  if (!/^[A-Z]{2}(-[A-Z0-9]{1,3})?$/.test(geo)) fail('参数无效：geo', 'OBJECT_INVALID_REF');
  const timeRange = query.get('timeRange') || 'today 12-m';
  if (!TREND_RANGES.has(timeRange)) fail('参数无效：timeRange', 'OBJECT_INVALID_REF');
  return { term, geo, timeRange };
}

async function resolveTrend(address, ctx) {
  const options = parseTrend(address);
  const rows = await callRows(ctx, 'gouda_trend', {
    searchTerms: [options.term],
    geo: options.geo,
    timeRange: options.timeRange,
    interestOverTime: true,
    interestByRegion: true,
    relatedQueries: true,
    relatedTopics: false,
    compareMode: false,
    trendingNow: false,
    language: 'en-US',
    maxTerms: 1
  });
  const row = rows.find((item) => item && item.searchTerm === options.term)
    || rows.find((item) => item && item.type === 'keyword')
    || rows[0];
  if (!row) fail('未返回趋势记录', 'OBJECT_NOT_FOUND');
  if (row.status === 'error') fail(String(row.error || 'Google Trends 读取失败'));
  return { type: 'trend', data: row };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') fail('地址必须为字符串', 'OBJECT_INVALID_REF');
  if (address.startsWith('contact=')) return resolveContact(address.slice('contact='.length), ctx);
  if (address.startsWith('review=')) return resolveReview(address, ctx);
  if (address.startsWith('transcript=')) return resolveTranscript(address, ctx);
  if (address.startsWith('trend=')) return resolveTrend(address, ctx);
  fail(`未知地址：${address}`, 'OBJECT_INVALID_REF');
}
