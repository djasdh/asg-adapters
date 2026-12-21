const ADAPTER_ID = 'does-it-work-in-97ad9a4a';
const SITE = 'https://doesitworkin.com';
const SLUG_PATTERN = '[a-z0-9]+(?:-[a-z0-9]+)*';
const REF_RE = new RegExp(`^map=(${SLUG_PATTERN})$`);
const GUIDE_PATH_RE = new RegExp(`^/?(${SLUG_PATTERN})/maps$`);

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function upstreamError(response) {
  const parts = Array.isArray(response?.content) ? response.content : [];
  const text = parts
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join(' ')
    .trim();
  return text || '上游工具返回错误';
}

function parsePayload(response) {
  if (response?.structuredContent != null) return response.structuredContent;
  const parts = Array.isArray(response?.content) ? response.content : [];
  const text = parts
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .join('')
    .trim();
  if (!text) throw new Error('上游返回空内容');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function asGuide(payload) {
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) return payload;
  const text = typeof payload === 'string' ? payload.trim() : '';
  if (!text) throw new Error('上游指南内容为空');
  return { content: text };
}

function cleanText(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function pickTitle(guide, slug) {
  for (const key of ['title', 'name', 'headline']) {
    const value = cleanText(guide[key]);
    if (value) return value;
  }
  return `${slug} 地图与导航指南`;
}

function mapGuideError(slug, message) {
  if (/not[\s_-]*found|unknown|no\s+guide|不存在|未找到/i.test(message)) {
    return fail('OBJECT_NOT_FOUND', `未收录 ${slug} 的地图与导航指南`);
  }
  return new Error(`读取地图与导航指南失败：${message}`);
}

export async function resolve(address, _options, ctx) {
  const match = REF_RE.exec(String(address ?? ''));
  if (!match) throw fail('OBJECT_INVALID_REF', '地址格式应为 map=<国家或地区 slug>');
  const slug = match[1];
  const path = `/${slug}/maps`;
  const response = await ctx.mcp.call('get_guide', { path });
  if (response?.isError) throw mapGuideError(slug, upstreamError(response));
  const guide = asGuide(parsePayload(response));
  return {
    type: 'map',
    data: {
      slug,
      path,
      url: `${SITE}${path}`,
      title: pickTitle(guide, slug),
      guide
    }
  };
}

function clampLimit(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 8;
  return Math.min(Math.floor(n), 20);
}

function searchFailure(startedAt, kind, message) {
  return {
    ok: false,
    latencyMs: Date.now() - startedAt,
    error: { kind, message }
  };
}

function toMapSlug(value) {
  if (typeof value !== 'string') return null;
  const cleaned = value
    .trim()
    .replace(/^https?:\/\/[^/]+/i, '')
    .replace(/[?#].*$/, '')
    .replace(/\.(?:md|json)$/i, '')
    .replace(/\/+$/, '');
  const match = GUIDE_PATH_RE.exec(cleaned);
  return match ? match[1] : null;
}

function registerHit(obj, hits) {
  const slug = toMapSlug(obj.path) ?? toMapSlug(obj.url) ?? toMapSlug(obj.href) ?? toMapSlug(obj.link);
  if (!slug) return;
  const title = cleanText(obj.title ?? obj.name ?? obj.heading);
  const summary = cleanText(obj.description ?? obj.summary ?? obj.snippet ?? obj.excerpt);
  const text = [title || `${slug} 地图与导航指南`, summary].filter(Boolean).join('：').slice(0, 500);
  const previous = hits.get(slug);
  if (!previous || text.length > previous.text.length) hits.set(slug, { slug, text });
}

function walk(value, hits, depth = 0) {
  if (depth > 8 || !value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) walk(item, hits, depth + 1);
    return;
  }
  registerHit(value, hits);
  for (const child of Object.values(value)) walk(child, hits, depth + 1);
}

function extractMapResults(payload, limit) {
  const hits = new Map();
  walk(payload, hits);
  return [...hits.values()].slice(0, limit).map((hit) => ({
    ref: `${ADAPTER_ID}@map=${hit.slug}`,
    text: hit.text
  }));
}

export const engine = {
  id: 'gateway.search:does-it-work-in-97ad9a4a',
  group: 'gateway.search',
  name: 'does-it-work-in',
  displayName: 'Does It Work In 地图指南',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['中国 Google Maps 能用吗', '日本导航应用可用性', '香港地图应用']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      const q = String(query ?? '').trim();
      if (!q) return searchFailure(startedAt, 'input', '查询不能为空');
      try {
        const response = await ctx.mcp.call('search_guides', { q, topic: 'maps' });
        if (response?.isError) throw new Error(upstreamError(response));
        const limit = clampLimit(options?.recallLimit);
        const results = extractMapResults(parsePayload(response), limit);
        return { ok: true, latencyMs: Date.now() - startedAt, results };
      } catch (error) {
        return searchFailure(startedAt, 'api', error?.message || '搜索上游地图指南失败');
      }
    }
  }
};
