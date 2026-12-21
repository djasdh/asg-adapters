const ADAPTER_ID = 'pressbox-news-wire-154557c1';
const RELEASE_PREFIX = `${ADAPTER_ID}@release=`;
const LIST_KEYS = ['results', 'releases', 'items', 'records', 'articles', 'news', 'documents', 'hits', 'edges', 'rows', 'data'];

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function pickString(object, keys) {
  if (!isObject(object)) return '';
  for (const key of keys) {
    const value = object[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number') return String(value);
  }
  return '';
}

function oneLine(value, max = 500) {
  if (value === null || value === undefined) return '';
  const text = String(value).replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function parseTextPayload(response) {
  const content = Array.isArray(response?.content) ? response.content : [];
  const texts = content.filter((part) => part?.type === 'text' && typeof part.text === 'string');
  if (texts.length === 0) return null;
  const raw = texts.map((part) => part.text).join('\n');
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function resultPayload(response) {
  if (response?.structuredContent !== undefined && response.structuredContent !== null) {
    return response.structuredContent;
  }
  return parseTextPayload(response);
}

function errorObjectText(payload) {
  if (!isObject(payload)) return '';
  const message = payload.message ?? payload.error?.message ?? payload.error;
  if (typeof message !== 'string') return '';
  return oneLine(message, 400);
}

function upstreamErrorText(response) {
  const payload = parseTextPayload(response);
  if (typeof payload === 'string') {
    const text = oneLine(payload, 400);
    if (text) return text;
  }
  const structured = errorObjectText(payload);
  return structured || '上游工具返回错误';
}

function errorCodeFor(text) {
  if (/auth|login|unauthori[sz]ed|forbidden|401|403/i.test(text)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/not found|no such|404|不存在/i.test(text)) {
    return 'OBJECT_NOT_FOUND';
  }
  return 'OBJECT_UPSTREAM_ERROR';
}

async function callTool(ctx, name, variants) {
  let lastError = null;
  for (const args of variants) {
    const response = await ctx.mcp.call(name, args);
    if (!response?.isError) return response;
    lastError = response;
  }
  const detail = lastError ? upstreamErrorText(lastError) : '上游工具无响应';
  throw fail(`Pressbox 上游读取失败：${detail}`, errorCodeFor(detail));
}

function coerceList(value, depth = 0) {
  if (Array.isArray(value)) return value;
  if (!isObject(value) || depth > 2) return [];
  for (const key of LIST_KEYS) {
    const found = coerceList(value[key], depth + 1);
    if (found.length > 0) return found;
  }
  return [];
}

function unwrapNode(value) {
  return isObject(value?.node) ? value.node : value;
}

function idFromUrl(url) {
  if (!url) return '';
  try {
    const parsed = new URL(url);
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length === 0) return '';
    return decodeURIComponent(parts[parts.length - 1]).replace(/\.html?$/i, '');
  } catch {
    return '';
  }
}

function itemUrl(raw) {
  const item = unwrapNode(raw);
  if (!isObject(item)) return '';
  const direct = pickString(item, [
    'url', 'canonical_url', 'canonicalUrl', 'public_url', 'publicUrl',
    'source_url', 'sourceUrl', 'permalink', 'link',
  ]);
  if (direct) return direct;
  const seo = isObject(item.seo) ? item.seo : {};
  const canonical = pickString(seo, ['canonical', 'canonical_url', 'canonicalUrl', 'url']);
  if (canonical) return canonical;
  return isObject(item.source) ? pickString(item.source, ['url', 'link']) : '';
}

function itemId(raw) {
  const item = unwrapNode(raw);
  const direct = pickString(item, [
    'id', 'release_id', 'releaseId', 'uuid', 'press_release_id', 'pressReleaseId', 'slug',
  ]);
  if (direct) return direct;
  return idFromUrl(itemUrl(item));
}

function itemTitle(raw) {
  return pickString(unwrapNode(raw), ['title', 'headline', 'name', 'subject']);
}

function itemDate(raw) {
  return pickString(unwrapNode(raw), [
    'published_at', 'publishedAt', 'published_on', 'publishedOn',
    'published_date', 'publishedDate', 'date', 'created_at', 'createdAt',
  ]);
}

function itemSummary(raw) {
  return pickString(unwrapNode(raw), ['summary', 'excerpt', 'description', 'subtitle', 'dek']);
}

function itemIssuer(raw) {
  const item = unwrapNode(raw);
  if (!isObject(item)) return '';
  for (const key of ['issuer', 'company', 'organization', 'source']) {
    const value = item[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (isObject(value)) {
      const name = pickString(value, ['name', 'title', 'company_name', 'companyName']);
      if (name) return name;
    }
  }
  return pickString(item, ['issuer_name', 'issuerName', 'company_name', 'companyName']);
}

function candidateText(raw) {
  const item = unwrapNode(raw);
  const parts = [];
  const title = oneLine(itemTitle(item), 160);
  if (title) parts.push(title);
  const date = oneLine(itemDate(item), 40);
  if (date) parts.push(`日期=${date}`);
  const issuer = oneLine(itemIssuer(item), 80);
  if (issuer) parts.push(`发布方=${issuer}`);
  const url = oneLine(itemUrl(item), 300);
  if (url) parts.push(`来源=${url}`);
  const summary = oneLine(itemSummary(item), 240);
  if (summary) parts.push(summary);
  return parts.join(' | ');
}

function toCandidate(raw) {
  const id = itemId(raw);
  if (!id) return null;
  return {
    ref: `${RELEASE_PREFIX}${encodeURIComponent(id)}`,
    text: candidateText(raw) || `标题=${id}`,
  };
}

function mapCandidates(rows) {
  const candidates = rows.map(toCandidate).filter(Boolean);
  if (rows.length > 0 && candidates.length === 0) {
    throw fail('Pressbox 返回了记录，但缺少可定位的发布 ID', 'OBJECT_INVALID_RESPONSE');
  }
  return candidates;
}

function rowsFrom(response, label) {
  const payload = resultPayload(response);
  if (payload === null || payload === undefined) {
    throw fail(`Pressbox ${label}响应为空`, 'OBJECT_UPSTREAM_ERROR');
  }
  return coerceList(payload);
}

async function fetchLatest(ctx) {
  const response = await callTool(ctx, 'latest_pressbox_news', [{}, { limit: 20 }]);
  return mapCandidates(rowsFrom(response, '最新发布'));
}

async function fetchSearch(query, ctx) {
  const response = await callTool(ctx, 'search_pressbox_news', [
    { query },
    { q: query },
    { query, limit: 20 },
  ]);
  return mapCandidates(rowsFrom(response, '搜索'));
}

function unwrapRelease(payload) {
  let value = payload;
  if (Array.isArray(value)) {
    if (value.length !== 1) return null;
    value = value[0];
  }
  if (!isObject(value)) return null;
  for (const key of ['release', 'press_release', 'pressRelease', 'result', 'item', 'data']) {
    const inner = value[key];
    if (isObject(inner)) {
      return isObject(inner.release) ? inner.release : inner;
    }
  }
  return value;
}

async function fetchRelease(id, ctx) {
  const response = await callTool(ctx, 'get_pressbox_release', [
    { release_id: id },
    { id },
    { releaseId: id },
  ]);
  const release = unwrapRelease(resultPayload(response));
  if (!isObject(release)) {
    throw fail('Pressbox 发布详情响应格式无效', 'OBJECT_INVALID_RESPONSE');
  }
  return release;
}

async function fetchLatestRelease(ctx) {
  const response = await callTool(ctx, 'latest_pressbox_news', [{}, { limit: 20 }]);
  const rows = rowsFrom(response, '最新发布');
  if (rows.length === 0) {
    throw fail('Pressbox 当前没有可读取的已发布新闻稿', 'OBJECT_NOT_FOUND');
  }
  const release = unwrapRelease(rows[0]);
  if (!isObject(release)) {
    throw fail('Pressbox 最新发布响应格式无效', 'OBJECT_INVALID_RESPONSE');
  }
  return release;
}

function decodePart(value) {
  try {
    const text = decodeURIComponent(value).trim();
    if (!text) throw new Error('empty');
    return text;
  } catch {
    throw fail('Pressbox 引用编码无效或为空', 'OBJECT_INVALID_REF');
  }
}

function newsCollection(items, source, query) {
  const data = { items, source };
  if (query) data.query = query;
  return { type: 'news', data };
}

export async function resolve(address, _context, ctx) {
  const text = typeof address === 'string' ? address : '';
  if (text === 'news=latest') {
    return newsCollection(await fetchLatest(ctx), 'latest');
  }
  if (text.startsWith('news=q=')) {
    const query = decodePart(text.slice('news=q='.length));
    return newsCollection(await fetchSearch(query, ctx), 'search', query);
  }
  if (text === 'release=latest') {
    return { type: 'release', data: await fetchLatestRelease(ctx) };
  }
  if (text.startsWith('release=')) {
    const id = decodePart(text.slice('release='.length));
    return { type: 'release', data: await fetchRelease(id, ctx) };
  }
  throw fail(
    '未知 Pressbox 地址；支持 news=latest、news=q=<关键词>、release=<发布ID> 或 release=latest',
    'OBJECT_INVALID_REF',
  );
}

export const engine = {
  id: 'gateway.search:pressbox-news-wire-154557c1',
  group: 'gateway.search',
  name: 'pressbox-news-wire-154557c1',
  displayName: 'Pressbox News Wire',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'renewable energy press release',
        'AI startup funding announcement',
        'new product launch news',
      ],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      try {
        if (options?.signal?.aborted) throw fail('搜索已取消', 'SEARCH_ABORTED');
        const cleaned = oneLine(query, 500);
        if (!cleaned) throw fail('搜索关键词不能为空', 'OBJECT_INVALID_REF');
        let results = await fetchSearch(cleaned, ctx);
        const recallLimit = Number(options?.recallLimit);
        if (Number.isInteger(recallLimit) && recallLimit > 0) {
          results = results.slice(0, recallLimit);
        }
        return { ok: true, latencyMs: Date.now() - startedAt, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: { kind: 'api', message: error?.message || 'Pressbox 搜索失败' },
        };
      }
    },
  },
};
