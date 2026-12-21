const SOURCE = 'youtube_search_results_scraper_keywo';
const REF_TYPE = 'search-result';
const MAX_RESULTS = 100;
const DEFAULT_RESULTS = 10;

export async function resolve(address, options, ctx) {
  const { query, rank } = parseRef(address);
  const items = await runSearch(query, rank, options ? options.signal : undefined, ctx);
  const item = items.find((entry) => entry.rank === rank);
  if (!item) {
    throw fail(`未找到关键词“${query}”的第 ${rank} 条搜索结果`, 'OBJECT_NOT_FOUND');
  }
  return { type: REF_TYPE, data: item };
}

export const engine = {
  id: 'gateway.search:youtube-search-results-scraper-keywo-41f31eba',
  group: 'gateway.search',
  name: 'youtube-search-results-scraper-keywo-41f31eba',
  displayName: 'YouTube 搜索结果',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'javascript tutorial',
        'Apify YouTube scraper 教程'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const keyword = oneLine(query);
      if (!keyword) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: '搜索关键词不能为空' }
        };
      }
      const limit = normalizeLimit(options && options.recallLimit);
      try {
        const items = await runSearch(keyword, limit, options && options.signal, ctx);
        const results = items.slice(0, limit).map((item) => ({
          ref: makeRef(keyword, item.rank),
          text: formatText(item)
        }));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        const message = oneLine(error && error.message ? error.message : 'YouTube 搜索失败');
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: message.slice(0, 300) }
        };
      }
    }
  }
};

async function runSearch(query, limit, signal, ctx) {
  try {
    const result = await ctx.mcp.call(
      SOURCE,
      { searchQuery: query, maxResults: Math.max(1, Math.min(MAX_RESULTS, limit)) },
      { signal }
    );
    return extractItems(result);
  } catch (error) {
    if (error && typeof error.code === 'string' && error.code.startsWith('OBJECT_')) {
      throw error;
    }
    throw mapCallError(error);
  }
}

function parseRef(address) {
  const prefix = `${REF_TYPE}=`;
  if (typeof address !== 'string' || !address.startsWith(prefix)) {
    throw fail(`未知地址，应为 ${REF_TYPE}=q=<关键词>&rank=<名次>`, 'OBJECT_INVALID_REF');
  }
  const params = new URLSearchParams(address.slice(prefix.length));
  const query = (params.get('q') || '').trim();
  if (!query) {
    throw fail('搜索引用缺少关键词 q', 'OBJECT_INVALID_REF');
  }
  return { query, rank: parseRank(params.get('rank')) };
}

function parseRank(value) {
  if (!/^\d+$/.test(value || '')) {
    throw fail('搜索引用缺少有效的正整数名次 rank', 'OBJECT_INVALID_REF');
  }
  const rank = Number(value);
  if (rank < 1 || rank > MAX_RESULTS) {
    throw fail(`搜索名次必须在 1 到 ${MAX_RESULTS} 之间`, 'OBJECT_INVALID_REF');
  }
  return rank;
}

function makeRef(query, rank) {
  return `${REF_TYPE}=q=${encodeURIComponent(query)}&rank=${rank}`;
}

function normalizeLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 1) {
    return DEFAULT_RESULTS;
  }
  return Math.min(MAX_RESULTS, Math.floor(number));
}

function formatText(item) {
  const parts = [`${item.rank}. ${item.title}`];
  if (item.channel) parts.push(`频道：${item.channel}`);
  if (item.views != null) parts.push(`播放：${item.views}`);
  parts.push(item.url);
  return oneLine(parts.join(' | '));
}

function extractItems(result) {
  const payload = payloadFromResult(result);
  const rawItems = findItems(payload);
  if (!rawItems) {
    throw fail('上游响应中未找到搜索结果', 'OBJECT_UPSTREAM_ERROR');
  }
  const items = rawItems.map(normalizeItem).filter(Boolean);
  if (items.length === 0) {
    throw fail('上游响应中没有可解析的搜索结果', 'OBJECT_UPSTREAM_ERROR');
  }
  return items;
}

function payloadFromResult(result) {
  if (result && result.isError) {
    throw upstreamError(result);
  }
  if (result && result.structuredContent != null) {
    return result.structuredContent;
  }
  return parseJsonText(textFromResult(result));
}

function textFromResult(result) {
  const content = result && result.content;
  if (!Array.isArray(content)) return '';
  const part = content.find((entry) => entry && entry.type === 'text' && typeof entry.text === 'string');
  return part ? part.text : '';
}

function parseJsonText(text) {
  if (!text) {
    throw fail('上游未返回搜索数据', 'OBJECT_UPSTREAM_ERROR');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游搜索数据不是有效 JSON', 'OBJECT_UPSTREAM_ERROR');
  }
}

function upstreamError(result) {
  const text = oneLine(textFromResult(result) || '上游返回工具错误');
  const code = /(auth|unauthor|token|401|403|forbidden)/i.test(text)
    ? 'OBJECT_AUTH_REQUIRED'
    : 'OBJECT_UPSTREAM_ERROR';
  return fail(`YouTube 搜索失败：${text.slice(0, 300)}`, code);
}

function mapCallError(error) {
  const message = oneLine(error && error.message ? error.message : error) || '未知错误';
  const code = /(auth|unauthor|token|401|403|forbidden)/i.test(message)
    ? 'OBJECT_AUTH_REQUIRED'
    : 'OBJECT_UPSTREAM_ERROR';
  return fail(`YouTube 搜索调用失败：${message.slice(0, 300)}`, code);
}

function findItems(value, depth = 0) {
  if (depth > 6 || value == null) return null;
  if (Array.isArray(value)) return itemsFromArray(value, depth);
  if (typeof value !== 'object') return null;
  for (const child of childPayloads(value)) {
    const found = findItems(child, depth + 1);
    if (found) return found;
  }
  return null;
}

function itemsFromArray(value, depth) {
  const direct = value.filter(looksLikeItem);
  if (direct.length > 0) return direct;
  for (const entry of value) {
    const found = findItems(entry, depth + 1);
    if (found) return found;
  }
  return null;
}

function childPayloads(value) {
  const seen = new Set();
  const children = [];
  const keys = ['items', 'results', 'data', 'datasetItems', 'output', 'value', 'content'];
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(value, key)) {
      seen.add(value[key]);
      children.push(value[key]);
    }
  }
  for (const child of Object.values(value)) {
    if (!seen.has(child)) children.push(child);
  }
  return children;
}

function looksLikeItem(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return ['url', 'link', 'title', 'videoId'].some((key) => typeof value[key] === 'string');
}

function normalizeItem(raw, index) {
  const url = firstText(raw, ['url', 'link', 'videoUrl', 'watchUrl']);
  const title = firstText(raw, ['title', 'videoTitle', 'name']);
  if (!url || !title) return null;
  return {
    rank: rankValue(raw, index),
    title,
    url,
    videoId: firstText(raw, ['videoId', 'id']) || idFromUrl(url),
    channel: channelValue(raw),
    views: viewValue(pick(raw, ['views', 'viewCount', 'viewsCount'])),
    published: firstText(raw, ['publishedTime', 'published', 'uploadDate', 'publishDate']),
    duration: firstText(raw, ['duration', 'durationText', 'lengthText'])
  };
}

function rankValue(raw, index) {
  const value = Number(pick(raw, ['rank', 'position']));
  if (Number.isInteger(value) && value > 0) return value;
  return index + 1;
}

function channelValue(raw) {
  const direct = firstText(raw, ['channel', 'channelName', 'channelTitle', 'author']);
  if (direct) return direct;
  const channel = raw.channel;
  if (channel && typeof channel === 'object') {
    return firstText(channel, ['name', 'title', 'handle']);
  }
  return null;
}

function firstText(source, keys) {
  return textValue(pick(source, keys));
}

function pick(source, keys) {
  for (const key of keys) {
    if (source[key] != null) return source[key];
  }
  return null;
}

function textValue(value) {
  if (typeof value === 'string') return value.trim() || null;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return null;
}

function viewValue(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const text = textValue(value);
  if (!text) return null;
  const compact = text.replace(/,/g, '');
  if (/^\d+$/.test(compact)) return Number(compact);
  return text;
}

function idFromUrl(url) {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.hostname === 'youtu.be') return parsed.pathname.slice(1) || null;
    const id = parsed.searchParams.get('v');
    if (id) return id;
    const parts = parsed.pathname.split('/').filter(Boolean);
    return parts[0] === 'shorts' && parts[1] ? parts[1] : null;
  } catch {
    return null;
  }
}

function oneLine(value) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
}

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}
