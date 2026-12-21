const ADAPTER_ID = 'kineticist-1dcf900e';
const BASE_URL = 'https://www.kineticist.com';
const SEARCH_TOOL = 'search';
const TYPES = new Set(['game', 'news', 'place']);

const URL_KEYS = ['url', 'link', 'href', 'pageUrl', 'page_url', 'permalink', 'webUrl', 'web_url'];
const TITLE_KEYS = ['title', 'name', 'headline', 'label'];
const SUMMARY_KEYS = ['summary', 'description', 'excerpt', 'snippet', 'subtitle', 'blurb', 'text'];
const SLUG_KEYS = ['slug', 'handle'];
const ID_KEYS = ['id', 'uuid', 'pageId', 'page_id'];
const TYPE_KEYS = ['type', 'kind', 'category', 'entityType', 'entity_type', 'resultType', 'result_type', 'group'];

function cleanText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function isObject(value) {
  return value !== null && typeof value === 'object';
}

function normalizeSlug(value) {
  let s = String(value ?? '').trim();
  if (!s) return '';
  try {
    s = decodeURIComponent(s);
  } catch {
    // 保留原始文本，后续仍可生成安全 slug。
  }
  s = s.split(/[?#]/)[0].replace(/^\/+|\/+$/g, '').split('/').pop() || '';
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 120);
}

function usableSlug(slug) {
  if (!slug || slug.length > 120) return false;
  if (!/[a-z]/.test(slug)) return false;
  return !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(slug);
}

function queryFromSlug(slug) {
  return String(slug).replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function getStr(obj, keys) {
  for (const key of keys) {
    const value = obj?.[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function getUrl(obj) {
  const raw = getStr(obj, URL_KEYS);
  if (!raw) return '';
  try {
    const url = new URL(raw, BASE_URL);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    return url.href;
  } catch {
    return '';
  }
}

function typeFromWord(raw) {
  const value = raw.toLowerCase();
  if (/game|machine/.test(value)) return 'game';
  if (/news|article|story/.test(value)) return 'news';
  if (/place|venue|location/.test(value)) return 'place';
  return '';
}

function typeFromPath(url) {
  if (!url) return '';
  let path;
  try {
    path = new URL(url).pathname.toLowerCase();
  } catch {
    return '';
  }
  if (/\/(games?|machines?)(\/|$)/.test(path)) return 'game';
  if (/\/(news|articles?|stories)(\/|$)/.test(path)) return 'news';
  if (/\/(places?|venues?|locations?|where-to-play)(\/|$)/.test(path)) return 'place';
  return '';
}

function inferType(record) {
  return typeFromWord(getStr(record, TYPE_KEYS)) || typeFromPath(getUrl(record));
}

function slugOf(record) {
  const fromField = normalizeSlug(getStr(record, SLUG_KEYS));
  if (usableSlug(fromField)) return fromField;
  const url = getUrl(record);
  if (!url) return '';
  const fromUrl = normalizeSlug(new URL(url).pathname);
  return usableSlug(fromUrl) ? fromUrl : '';
}

function textOf(result) {
  const parts = [];
  const content = Array.isArray(result?.content) ? result.content : [];
  for (const item of content) {
    if (item?.type === 'text' && typeof item.text === 'string') parts.push(item.text);
  }
  return parts.join('\n').trim();
}

function tryJson(text) {
  const stripped = String(text).trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
  try {
    return JSON.parse(stripped);
  } catch {
    return null;
  }
}

function unpack(result) {
  const sc = result?.structuredContent;
  if (sc && typeof sc === 'object' && Object.keys(sc).length > 0) return sc;
  const text = textOf(result);
  if (!text) return {};
  return tryJson(text) ?? { text };
}

function upstreamError(source) {
  const text = source?.message || textOf(source) || '上游工具调用失败';
  const auth = /unauthor|forbidden|sign.?in|api.?key|401|403/i.test(text);
  return Object.assign(new Error(`Kineticist 读取失败：${text.slice(0, 300)}`), {
    code: auth ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR',
  });
}

function looksLikeRecord(value) {
  return Boolean(getUrl(value)) || Boolean(getStr(value, TITLE_KEYS));
}

function pushAll(items, stack) {
  for (const item of items) stack.push(item);
}

function pushChildren(obj, stack) {
  for (const child of Object.values(obj)) {
    if (isObject(child)) stack.push(child);
  }
}

function visitNode(value, stack, out, seen) {
  if (!isObject(value) || seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) return pushAll(value, stack);
  if (looksLikeRecord(value)) out.push(value);
  pushChildren(value, stack);
}

function collectTree(root) {
  const out = [];
  const seen = new Set();
  const stack = [root];
  while (stack.length) visitNode(stack.pop(), stack, out, seen);
  return out;
}

function recordFromLine(line) {
  const raw = line.trim();
  if (!raw) return null;
  const urlMatch = raw.match(/https?:\/\/[^\s)\]>]+/);
  if (!urlMatch) return null;
  const link = urlMatch[0].replace(/[.,;:]+$/, '');
  const markdownTitle = /\[([^\]]+)\]\(/.exec(raw)?.[1];
  const title = markdownTitle || cleanText(raw.replace(urlMatch[0], '').replace(/^[\s\-*•\d.]+/, ''));
  if (!title) return null;
  const summary = cleanText(raw.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(urlMatch[0], ''));
  return { title: title.slice(0, 200), link, summary };
}

function recordsFromText(text) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    const record = recordFromLine(line);
    if (record) out.push(record);
  }
  return out;
}

function extractRecords(data) {
  const tree = collectTree(data);
  const text = typeof data?.text === 'string' ? data.text : '';
  if (!text) return tree;
  return [...tree, ...recordsFromText(text)];
}

async function searchRecords(query, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(SEARCH_TOOL, { query });
  } catch (error) {
    throw upstreamError(error);
  }
  if (result?.isError) throw upstreamError(result);
  return extractRecords(unpack(result));
}

function matchesRecord(record, type, wanted) {
  if (inferType(record) !== type) return false;
  if (slugOf(record) === wanted) return true;
  return normalizeSlug(getStr(record, TITLE_KEYS)) === wanted;
}

function matchRecord(records, type, slug) {
  const wanted = normalizeSlug(slug);
  return records.find((record) => matchesRecord(record, type, wanted));
}

function buildObjectData(record, slug) {
  const data = { ...record };
  const url = getUrl(record);
  const summary = cleanText(getStr(record, SUMMARY_KEYS));
  data.id = getStr(record, ID_KEYS) || slug;
  data.slug = slug;
  data.title = getStr(record, TITLE_KEYS) || slug.replace(/-/g, ' ');
  if (url) data.url = url;
  else delete data.url;
  if (summary) data.summary = summary;
  else delete data.summary;
  return data;
}

function parseAddress(address) {
  const match = /^(game|news|place)=([A-Za-z0-9][A-Za-z0-9._~-]{0,199})$/.exec(String(address ?? '').trim());
  if (!match) {
    throw Object.assign(new Error('未知地址，应为 game=<slug>、news=<slug> 或 place=<slug>'), {
      code: 'OBJECT_INVALID_REF',
    });
  }
  return { type: match[1], slug: normalizeSlug(match[2]) };
}

export async function resolve(address, context, ctx) {
  const { type, slug } = parseAddress(address);
  if (!usableSlug(slug)) {
    throw Object.assign(new Error('对象地址中的 slug 无效'), { code: 'OBJECT_INVALID_REF' });
  }
  const records = await searchRecords(queryFromSlug(slug), ctx);
  const record = matchRecord(records, type, slug);
  if (!record) {
    throw Object.assign(new Error(`Kineticist 中未找到 ${type}：${slug}`), { code: 'OBJECT_NOT_FOUND' });
  }
  return { type, data: buildObjectData(record, slug) };
}

function toSearchResult(record) {
  const type = inferType(record);
  if (!TYPES.has(type)) return null;
  const slug = slugOf(record);
  if (!slug) return null;
  const title = getStr(record, TITLE_KEYS);
  if (!title) return null;
  const summary = cleanText(getStr(record, SUMMARY_KEYS));
  const text = cleanText(summary ? `${title} — ${summary}` : title).slice(0, 600);
  return { ref: `${ADAPTER_ID}@${type}=${slug}`, text };
}

function buildResults(records, limit) {
  const out = [];
  const seen = new Set();
  for (const record of records) {
    if (out.length >= limit) break;
    const item = toSearchResult(record);
    if (!item || seen.has(item.ref)) continue;
    seen.add(item.ref);
    out.push(item);
  }
  return out;
}

function limitOf(options) {
  const value = Number(options?.recallLimit);
  if (!Number.isFinite(value) || value <= 0) return 10;
  return Math.min(Math.floor(value), 20);
}

export const engine = {
  id: 'gateway.search:kineticist-1dcf900e',
  group: 'gateway.search',
  name: 'kineticist',
  displayName: 'Kineticist 弹球数据库',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Medieval Madness', 'Chicago pinball venues', 'pinball tournament news'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const q = typeof query === 'string' ? query.trim() : '';
      if (!q) {
        return { ok: false, latencyMs: 0, error: { kind: 'api', message: '查询不能为空' } };
      }
      try {
        const records = await searchRecords(q, ctx);
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: buildResults(records, limitOf(options)),
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || 'Kineticist 搜索失败' },
        };
      }
    },
  },
};
