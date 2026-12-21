const ADAPTER_ID = 'vr-org-vr-ar-xr-reader-7bdae2d1';
const PREFIX = `${ADAPTER_ID}@`;

const NEWS_BLOCKED = new Set(['news', 'originals', 'articles', 'article']);
const EVENT_BLOCKED = new Set(['events', 'event', 'calendar', 'upcoming']);
const ARTICLE_KEYS = new Set([
  'title', 'headline', 'body', 'bodyhtml', 'body_html', 'content', 'html',
  'slug', 'url', 'canonicalurl', 'canonical_url', 'publishedat', 'published_at'
]);

function codeError(message, code) {
  return Object.assign(new Error(message), { code });
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function oneLine(value, max = 300) {
  if (typeof value === 'number') value = String(value);
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, max);
}

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function firstText(record, keys) {
  for (const key of keys) {
    const text = oneLine(record[key]);
    if (text) return text;
  }
  return '';
}

function parseResult(result) {
  if (isRecord(result?.structuredContent)) return result.structuredContent;
  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content.find((part) => part?.type === 'text' && typeof part.text === 'string')?.text;
  if (typeof text !== 'string') {
    throw codeError('上游返回内容为空', 'OBJECT_UPSTREAM_ERROR');
  }
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function callTool(ctx, name, args) {
  const result = await ctx.mcp.call(name, args);
  if (result?.isError) {
    const content = Array.isArray(result.content) ? result.content : [];
    const detail = oneLine(content.map((part) => part?.text).filter((text) => typeof text === 'string').join(' '), 200);
    throw codeError(detail || `上游工具 ${name} 返回错误`, 'OBJECT_UPSTREAM_ERROR');
  }
  return parseResult(result);
}

function findObjectArray(value, depth = 0) {
  if (Array.isArray(value)) return value.filter(isRecord);
  if (!isRecord(value) || depth >= 4) return [];
  for (const child of Object.values(value)) {
    const found = findObjectArray(child, depth + 1);
    if (found.length) return found;
  }
  return [];
}

function pickArray(payload, keys) {
  if (isRecord(payload)) {
    for (const key of keys) {
      const value = payload[key];
      if (Array.isArray(value)) {
        const rows = value.filter(isRecord);
        if (rows.length) return rows;
      }
    }
  }
  return findObjectArray(payload);
}

function unwrapArticle(payload) {
  if (isRecord(payload)) {
    for (const key of ['article', 'data', 'result']) {
      if (isRecord(payload[key])) return payload[key];
    }
  }
  return payload;
}

function slugFromUrl(value) {
  if (typeof value !== 'string') return '';
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    const host = url.hostname.toLowerCase();
    if (host !== 'vr.org' && !host.endsWith('.vr.org')) return '';
    return toSlug(url.pathname);
  } catch {
    return '';
  }
}

function toSlug(value) {
  let text = oneLine(value, 500).replace(/^\/+|\/+$/g, '');
  if (!text) return '';
  if (/^https?:\/\//i.test(text)) return slugFromUrl(text);
  text = text.split(/[?#]/)[0];
  if (text.endsWith('.html')) text = text.slice(0, -5);
  const last = text.split('/').filter(Boolean).pop() || '';
  const slug = safeDecode(last);
  return /^[A-Za-z0-9][A-Za-z0-9._~-]{0,199}$/.test(slug) ? slug : '';
}

function urlSlug(value, blocked) {
  const slug = slugFromUrl(value);
  if (!slug) return '';
  return blocked.has(slug.toLowerCase()) ? '' : slug;
}

function slugFor(record) {
  if (!isRecord(record)) return '';
  const direct = toSlug(record.slug ?? record.articleSlug);
  if (direct) return direct;
  for (const key of ['url', 'canonicalUrl', 'canonical_url', 'canonical', 'link', 'permalink', 'href']) {
    const slug = urlSlug(record[key], NEWS_BLOCKED);
    if (slug) return slug;
  }
  return '';
}

function collectTags(record) {
  const parts = [];
  for (const key of ['category', 'categories', 'tags', 'source', 'author']) {
    const value = record[key];
    if (typeof value === 'string') parts.push(value);
    else if (Array.isArray(value)) parts.push(value.filter((item) => typeof item === 'string').join(' '));
  }
  return oneLine(parts.join(' '), 600);
}

function newsRef(record) {
  const slug = slugFor(record);
  if (!slug) return null;
  const title = firstText(record, ['title', 'headline', 'name']) || slug;
  const summary = oneLine(firstText(record, ['summary', 'excerpt', 'description', 'snippet', 'dek']), 300);
  return {
    ref: `${PREFIX}news=${encodeURIComponent(slug)}`,
    text: title,
    summary,
    haystack: `${title} ${summary} ${collectTags(record)}`.toLowerCase()
  };
}

function scalarKey(value) {
  if (typeof value === 'string') return oneLine(value, 200);
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function hashedKey(record) {
  const title = firstText(record, ['title', 'name']);
  if (!title) return '';
  const date = firstText(record, ['startDate', 'start_date', 'start', 'date', 'startsAt']);
  return `h_${Buffer.from(`${title}|${date}`).toString('base64url')}`;
}

function eventKey(record) {
  if (!isRecord(record)) return '';
  for (const field of ['id', 'eventId', 'event_id', 'slug']) {
    const key = scalarKey(record[field]);
    if (key) return key;
  }
  for (const field of ['url', 'link', 'permalink']) {
    const slug = urlSlug(record[field], EVENT_BLOCKED);
    if (slug) return slug;
  }
  return hashedKey(record);
}

function eventRef(record) {
  const key = eventKey(record);
  if (!key) return null;
  const title = firstText(record, ['title', 'name', 'headline']) || key;
  const when = firstText(record, ['startDate', 'start_date', 'start', 'date', 'startsAt']);
  const where = firstText(record, ['location', 'venue', 'city']);
  const detail = firstText(record, ['summary', 'description', 'excerpt']);
  const summary = oneLine([detail, when, where].filter(Boolean).join(' · '), 300);
  return {
    ref: `${PREFIX}event=${encodeURIComponent(key)}`,
    text: title,
    summary,
    haystack: `${title} ${summary} ${collectTags(record)}`.toLowerCase()
  };
}

function resultText(candidate) {
  const summary = oneLine(candidate.summary, 300);
  if (!summary) return candidate.text;
  return oneLine(`${candidate.text}：${summary}`, 600);
}

async function originalRecords(ctx) {
  const payload = await callTool(ctx, 'list_vr_originals', {});
  return pickArray(payload, ['originals', 'articles', 'items', 'results']);
}

async function eventRecords(ctx) {
  const payload = await callTool(ctx, 'get_vr_events', {});
  return pickArray(payload, ['events', 'items', 'results', 'data']);
}

async function latestSlug(ctx) {
  const records = await originalRecords(ctx);
  for (const record of records) {
    const slug = slugFor(record);
    if (slug) return slug;
  }
  throw codeError('没有可读取的 VR.org 原创文章', 'OBJECT_NOT_FOUND');
}

function validateArticle(data) {
  if (!isRecord(data)) {
    throw codeError('文章响应不是对象', 'OBJECT_UPSTREAM_ERROR');
  }
  const hasKnownField = Object.keys(data).some((key) => ARTICLE_KEYS.has(key.toLowerCase()));
  if (!hasKnownField) {
    throw codeError('文章响应缺少可识别字段', 'OBJECT_UPSTREAM_ERROR');
  }
  return data;
}

async function resolveNews(address, ctx) {
  const raw = oneLine(safeDecode(address.slice('news='.length)), 500);
  if (!raw) throw codeError('文章地址为空', 'OBJECT_INVALID_REF');
  const slug = raw === 'latest' ? await latestSlug(ctx) : toSlug(raw);
  if (!slug) throw codeError('文章地址格式不正确', 'OBJECT_INVALID_REF');
  const payload = await callTool(ctx, 'get_vr_article', { slug });
  return { type: 'news', data: validateArticle(unwrapArticle(payload)) };
}

async function resolveEvent(address, ctx) {
  const key = oneLine(safeDecode(address.slice('event='.length)), 500);
  if (!key) throw codeError('活动地址为空', 'OBJECT_INVALID_REF');
  const records = await eventRecords(ctx);
  for (const record of records) {
    if (key === 'next' || eventKey(record) === key) {
      return { type: 'event', data: record };
    }
  }
  throw codeError('未找到该活动', 'OBJECT_NOT_FOUND');
}

export async function resolve(address, _meta, ctx) {
  if (typeof address !== 'string') {
    throw codeError('未知地址', 'OBJECT_INVALID_REF');
  }
  if (address.startsWith('news=')) return resolveNews(address, ctx);
  if (address.startsWith('event=')) return resolveEvent(address, ctx);
  throw codeError('未知地址', 'OBJECT_INVALID_REF');
}

function tokenize(query) {
  return oneLine(query, 500).toLowerCase().split(' ').filter(Boolean).slice(0, 12);
}

function matchesHaystack(haystack, tokens) {
  return tokens.every((token) => haystack.includes(token));
}

function resultLimit(value) {
  const count = Math.trunc(Number(value));
  if (!Number.isFinite(count) || count < 1) return 12;
  return Math.min(count, 50);
}

function searchFailure(started, error) {
  const message = oneLine(error?.message ?? String(error ?? ''), 300) || '上游检索失败';
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: { kind: 'api', message }
  };
}

async function search(query, options, ctx) {
  const started = Date.now();
  try {
    const tokens = tokenize(query);
    const [originals, events] = await Promise.all([originalRecords(ctx), eventRecords(ctx)]);
    const candidates = originals.map(newsRef).concat(events.map(eventRef)).filter(Boolean);
    const hits = tokens.length === 0 ? [] : candidates.filter((candidate) => matchesHaystack(candidate.haystack, tokens));
    const results = hits.slice(0, resultLimit(options?.recallLimit)).map((candidate) => ({
      ref: candidate.ref,
      text: resultText(candidate)
    }));
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return searchFailure(started, error);
  }
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: 'vr-org',
  displayName: 'VR.org 原创与活动',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['Meta Quest', 'VR conference']
  }],
  runtime: { kind: 'search', search }
};
