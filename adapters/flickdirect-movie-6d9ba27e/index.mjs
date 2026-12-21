const ADAPTER_ID = 'flickdirect-movie-6d9ba27e';
const SEARCH_SOURCE = 'flickdirect_search_content';
const DETAILS_SOURCE = 'flickdirect_movie_details';
const SITE_ORIGIN = 'https://www.flickdirect.com';

const TITLE_KEYS = ['title', 'name', 'movieTitle', 'movie_title', 'label', 'heading'];
const URL_KEYS = ['url', 'link', 'href', 'uri', 'canonicalUrl', 'canonical_url', 'sourceUrl', 'source_url', 'movieUrl', 'movie_url', 'permalink'];
const SKIP_URL_KEY = /(image|icon|thumb|poster|logo|avatar|photo|img|artwork)/i;
const SNIPPET_KEYS = ['snippet', 'summary', 'description', 'excerpt', 'overview', 'blurb', 'subtitle', 'text', 'content'];
const NESTED_KEYS = ['movie', 'item', 'data', 'content', 'result'];

function asgError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function textFromContent(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  return parts
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function parseJsonText(text) {
  if (!text) return undefined;
  let value = text.trim();
  if (value.startsWith('```')) {
    value = value.replace(/^```[a-zA-Z0-9_-]*\s*/, '').replace(/\s*```$/, '').trim();
  }
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

function payloadOf(result) {
  const structured = result?.structuredContent;
  if (structured !== null && typeof structured === 'object' && Object.keys(structured).length > 0) {
    return structured;
  }
  const text = textFromContent(result);
  if (!text) throw asgError('UPSTREAM_ERROR', 'FlickDirect 上游未返回内容');
  const parsed = parseJsonText(text);
  if (parsed !== undefined && parsed !== null) return parsed;
  return { text };
}

async function callSource(ctx, source, args, signal) {
  const result = await ctx.mcp.call(source, args, signal ? { signal } : {});
  if (result?.isError) {
    const detail = textFromContent(result);
    throw asgError('UPSTREAM_ERROR', detail ? `FlickDirect 上游返回错误：${detail}` : 'FlickDirect 上游返回错误');
  }
  return payloadOf(result);
}

function pickString(obj, keys) {
  if (!obj || typeof obj !== 'object') return '';
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function absoluteSiteUrl(raw) {
  if (typeof raw !== 'string') return '';
  const value = raw.trim();
  if (!value) return '';
  if (value.startsWith('//')) return `https:${value}`;
  if (value.startsWith('/')) return `${SITE_ORIGIN}${value}`;
  if (/^https?:\/\//i.test(value)) return value;
  return '';
}

function isMovieSiteUrl(url) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    return /(^|\.)flickdirect\.com$/i.test(host) && host !== 'connect.flickdirect.com';
  } catch {
    return false;
  }
}

function nestedObjects(obj) {
  const result = [];
  if (!obj || typeof obj !== 'object') return result;
  for (const key of NESTED_KEYS) {
    const child = obj[key];
    if (child && typeof child === 'object' && !Array.isArray(child)) result.push(child);
  }
  return result;
}

function itemTitle(obj) {
  const direct = pickString(obj, TITLE_KEYS);
  if (direct) return direct;
  for (const child of nestedObjects(obj)) {
    const title = pickString(child, TITLE_KEYS);
    if (title) return title;
  }
  return '';
}

function pickUrlFrom(obj) {
  if (!obj || typeof obj !== 'object') return '';
  for (const key of URL_KEYS) {
    if (SKIP_URL_KEY.test(key)) continue;
    const url = absoluteSiteUrl(obj[key]);
    if (url && isMovieSiteUrl(url)) return url;
  }
  return '';
}

function itemUrl(obj) {
  const direct = pickUrlFrom(obj);
  if (direct) return direct;
  for (const child of nestedObjects(obj)) {
    const url = pickUrlFrom(child);
    if (url) return url;
  }
  return '';
}

function itemSnippet(obj) {
  const direct = pickString(obj, SNIPPET_KEYS);
  if (direct) return direct;
  for (const child of nestedObjects(obj)) {
    const snippet = pickString(child, SNIPPET_KEYS);
    if (snippet) return snippet;
  }
  return '';
}

function yearFromValue(value) {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 1800 && value <= 2200) {
    return String(value);
  }
  if (typeof value === 'string') {
    const match = /\b(18|19|20|21)\d{2}\b/.exec(value);
    if (match) return match[0];
  }
  return '';
}

function itemYear(obj) {
  const keys = ['year', 'releaseYear', 'release_year', 'releaseDate', 'release_date', 'date'];
  for (const source of [obj, ...nestedObjects(obj)]) {
    if (!source || typeof source !== 'object') continue;
    for (const key of keys) {
      if (!(key in source)) continue;
      const year = yearFromValue(source[key]);
      if (year) return year;
    }
  }
  return '';
}

function hasContainer(obj) {
  return Object.values(obj).some((value) => value && typeof value === 'object');
}

function visitElement(element, out, seen, depth) {
  if (!element || typeof element !== 'object') return;
  if (Array.isArray(element)) {
    collectCandidates(element, out, seen, depth + 1);
    return;
  }
  if (seen.has(element)) return;
  if (itemTitle(element) && (itemUrl(element) || itemSnippet(element) || !hasContainer(element))) {
    seen.add(element);
    out.push(element);
    return;
  }
  collectCandidates(element, out, seen, depth + 1);
}

function collectCandidates(value, out, seen, depth) {
  if (value === null || value === undefined || depth > 6) return;
  if (Array.isArray(value)) {
    for (const element of value) visitElement(element, out, seen, depth);
    return;
  }
  if (typeof value === 'object') {
    for (const child of Object.values(value)) collectCandidates(child, out, seen, depth + 1);
  }
}

function extractItems(payload) {
  const out = [];
  const seen = new Set();
  collectCandidates(payload, out, seen, 0);
  if (out.length === 0 && payload && typeof payload === 'object' && itemTitle(payload) && itemUrl(payload)) {
    out.push(payload);
  }
  return out;
}

function normTitle(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/\(\s*(18|19|20|21)\d{2}\s*\)/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function titleScore(title, target) {
  if (title === target) return 100;
  if (title.includes(target) || target.includes(title)) return 50;
  return 10;
}

function yearScore(item, year) {
  if (!year) return 0;
  const itemYearValue = itemYear(item);
  if (!itemYearValue) return 0;
  return itemYearValue === year ? 20 : -10;
}

function itemScore(item, target, year) {
  const title = itemTitle(item);
  if (!title) return -1;
  let score = titleScore(normTitle(title), target) + yearScore(item, year);
  if (!itemUrl(item)) score -= 100;
  return score;
}

function chooseMovieItem(items, title, year) {
  const target = normTitle(title);
  let best = null;
  let bestScore = -Infinity;
  for (const item of items) {
    const score = itemScore(item, target, year);
    if (score > bestScore) {
      bestScore = score;
      best = item;
    }
  }
  return best;
}

function decodePart(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function isUrlLike(value) {
  return /^https?:\/\//i.test(value) || value.startsWith('//') || value.startsWith('/');
}

function parseYear(query) {
  const value = new URLSearchParams(query).get('year');
  if (value === null) return '';
  if (!/^(18|19|20|21)\d{2}$/.test(value)) {
    throw asgError('OBJECT_INVALID_REF', '无效的年份参数');
  }
  return value;
}

function parseMovieRef(address) {
  const match = /^movie=(.+)$/.exec(address || '');
  if (!match) throw asgError('OBJECT_INVALID_REF', '无效的电影地址，应为 movie=...');
  const raw = match[1];
  const decoded = decodePart(raw);
  if (isUrlLike(decoded)) {
    const url = absoluteSiteUrl(decoded);
    if (!url || !isMovieSiteUrl(url)) throw asgError('OBJECT_INVALID_REF', '无效的 FlickDirect 影片 URL');
    return { url };
  }
  const queryIndex = raw.indexOf('?');
  const title = decodePart(queryIndex >= 0 ? raw.slice(0, queryIndex) : raw).trim();
  if (!title) throw asgError('OBJECT_INVALID_REF', '缺少影片名称');
  const year = queryIndex >= 0 ? parseYear(raw.slice(queryIndex + 1)) : '';
  return { title, year };
}

async function findMovieUrl(target, signal, ctx) {
  const args = { query: target.title };
  if (target.year) args.year = Number(target.year);
  const payload = await callSource(ctx, SEARCH_SOURCE, args, signal);
  const items = extractItems(payload);
  if (items.length === 0) throw asgError('OBJECT_NOT_FOUND', `未找到影片：${target.title}`);
  const best = chooseMovieItem(items, target.title, target.year);
  const url = best ? itemUrl(best) : '';
  if (!url) throw asgError('OBJECT_NOT_FOUND', `未找到影片详情地址：${target.title}`);
  return url;
}

export async function resolve(address, { signal } = {}, ctx) {
  const target = parseMovieRef(address);
  const url = target.url || await findMovieUrl(target, signal, ctx);
  const data = await callSource(ctx, DETAILS_SOURCE, { url }, signal);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw asgError('UPSTREAM_ERROR', 'FlickDirect 上游影片详情格式无效');
  }
  return { type: 'movie', data };
}

function singleLine(value, max = 320) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function buildMovieRef(title, year, url) {
  if (url && isMovieSiteUrl(url)) return `movie=${encodeURIComponent(url)}`;
  const base = `movie=${encodeURIComponent(title)}`;
  return year ? `${base}?year=${year}` : base;
}

function resultText(item) {
  const title = itemTitle(item);
  const year = itemYear(item);
  const url = itemUrl(item);
  const snippet = itemSnippet(item);
  const parts = [`${title}${year ? ` (${year})` : ''}`];
  if (snippet) parts.push(snippet);
  if (url) parts.push(url);
  return singleLine(parts.join(' — '));
}

function collectResults(items, limit) {
  const results = [];
  const seen = new Set();
  for (const item of items) {
    if (results.length >= limit) break;
    const title = itemTitle(item);
    if (!title) continue;
    const ref = `${ADAPTER_ID}@${buildMovieRef(title, itemYear(item), itemUrl(item))}`;
    if (seen.has(ref)) continue;
    seen.add(ref);
    results.push({ ref, text: resultText(item) });
  }
  return results;
}

function recallLimitOf(options) {
  const value = options?.recallLimit;
  if (Number.isInteger(value) && value > 0) return Math.min(value, 20);
  return 10;
}

export const engine = {
  id: 'gateway.search:flickdirect-movie-6d9ba27e',
  group: 'gateway.search',
  name: 'flickdirect',
  displayName: 'FlickDirect 影视',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['Inception', 'Dune', 'Christopher Nolan']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const keyword = typeof query === 'string' ? query.trim() : String(query ?? '').trim();
        if (!keyword) {
          return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message: '查询关键词不能为空' } };
        }
        const payload = await callSource(ctx, SEARCH_SOURCE, { query: keyword }, options?.signal);
        const results = collectResults(extractItems(payload), recallLimitOf(options));
        if (results.length === 0) {
          return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message: '未找到匹配的影视条目' } };
        }
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || String(error) }
        };
      }
    }
  }
};
