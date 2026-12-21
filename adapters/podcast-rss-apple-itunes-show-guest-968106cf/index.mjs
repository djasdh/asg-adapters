const ADAPTER_ID = 'podcast-rss-apple-itunes-show-guest-968106cf';
const TOOL_SEARCH = 'search_podcasts_and_rss';
const TOOL_INSPECT = 'inspect_podcast_rss_feeds';
const ADDRESS_RE = /^feed=([^\s]+)$/;
const AUTH_RE = /unauthori[sz]ed|forbidden|401|403|apify token|authorization/i;

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function toSingleLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function textOf(result) {
  if (!result) return '';
  if (Array.isArray(result.content)) {
    const block = result.content.find((item) => item && item.type === 'text' && typeof item.text === 'string');
    if (block) return block.text;
  }
  return typeof result.text === 'string' ? result.text : '';
}

function errorText(result) {
  if (result && result.error) {
    return typeof result.error === 'string' ? result.error : JSON.stringify(result.error);
  }
  return textOf(result).slice(0, 300);
}

function payload(result) {
  if (!result) fail('OBJECT_UPSTREAM_ERROR', '上游未返回结果');
  if (result.isError) {
    const message = errorText(result) || '上游工具调用失败';
    if (AUTH_RE.test(message)) fail('OBJECT_AUTH_REQUIRED', '上游需要有效的 Apify 访问令牌');
    fail('OBJECT_UPSTREAM_ERROR', message);
  }
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const raw = textOf(result);
  if (!raw) fail('OBJECT_UPSTREAM_ERROR', '上游未返回可解析数据');
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') return parsed;
  } catch {}
  fail('OBJECT_UPSTREAM_ERROR', '上游响应不是有效的 JSON 对象');
}

function encodeFeedRef(value) {
  if (typeof value !== 'string') return null;
  const feed = value.trim();
  if (!feed || feed.length > 2048 || /[\s\u0000-\u001f\u007f]/.test(feed)) return null;
  try {
    const parsed = new URL(feed);
    const valid = /^https?:$/.test(parsed.protocol) && !parsed.username && !parsed.password;
    if (!valid) return null;
  } catch {
    return null;
  }
  return `${ADAPTER_ID}@podcast=feed=${encodeURIComponent(feed)}`;
}

function decodeAddress(address) {
  const match = typeof address === 'string' ? ADDRESS_RE.exec(address) : null;
  if (!match) fail('OBJECT_INVALID_REF', '地址格式应为 feed=<URL 编码的 RSS/Atom Feed URL>');
  let feed;
  try {
    feed = decodeURIComponent(match[1]);
  } catch {
    fail('OBJECT_INVALID_REF', 'Feed URL 编码无效');
  }
  if (feed.length > 2048 || /[\s\u0000-\u001f\u007f]/.test(feed)) {
    fail('OBJECT_INVALID_REF', 'Feed URL 含非法字符');
  }
  let parsed;
  try {
    parsed = new URL(feed);
  } catch {
    fail('OBJECT_INVALID_REF', 'Feed URL 无法解析');
  }
  if (!/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password) {
    fail('OBJECT_INVALID_REF', '仅支持无内嵌凭据的 http/https Feed URL');
  }
  return feed;
}

function candidateText(podcast) {
  const parts = [toSingleLine(podcast.show_title || '未命名播客')];
  if (podcast.publisher_name) parts.push(toSingleLine(podcast.publisher_name));
  if (podcast.primary_genre) parts.push(toSingleLine(podcast.primary_genre));
  const episodes = Number(podcast.total_episodes);
  if (Number.isFinite(episodes)) parts.push(`${episodes} 集`);
  if (podcast.activity_tier) parts.push(toSingleLine(podcast.activity_tier));
  return parts.join(' | ');
}

function buildResults(podcasts, limit) {
  const results = [];
  for (const podcast of podcasts) {
    if (!podcast || typeof podcast !== 'object') continue;
    const ref = encodeFeedRef(podcast.feed_url);
    if (ref) results.push({ ref, text: candidateText(podcast) });
    if (results.length >= limit) break;
  }
  return results;
}

function clampLimit(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 15;
  return Math.max(1, Math.min(50, Math.trunc(numeric)));
}

export async function resolve(address, { signal, version }, ctx) {
  const feedUrl = decodeAddress(address);
  let result;
  try {
    result = await ctx.mcp.call(TOOL_INSPECT, {
      rss_urls: [feedUrl],
      max_episodes_per_feed: 5,
      max_feeds_to_fetch: 1,
      max_output_items: 1,
      allow_http_feeds: new URL(feedUrl).protocol === 'http:'
    });
  } catch (error) {
    if (error && typeof error.code === 'string' && error.code.startsWith('OBJECT_')) throw error;
    fail('OBJECT_UPSTREAM_ERROR', `上游调用失败: ${toSingleLine(error?.message || String(error)).slice(0, 200)}`);
  }
  const data = payload(result);
  const podcasts = Array.isArray(data.podcasts) ? data.podcasts : [];
  if (podcasts.length === 0) fail('OBJECT_NOT_FOUND', '该 Feed 未解析出播客对象');
  if (podcasts.length > 1) fail('OBJECT_NOT_FOUND', '上游返回多个播客，无法唯一确定目标');
  return { type: 'podcast', data: podcasts[0] };
}

export const engine = {
  id: 'gateway.search:podcast-rss-apple-itunes-show-guest-968106cf',
  group: 'gateway.search',
  name: 'podcast-rss-apple-itunes-show-guest-968106cf',
  displayName: '播客 RSS 与 Apple iTunes 情报',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['artificial intelligence', 'venture capital', 'cybersecurity']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const term = toSingleLine(query);
        if (!term) throw new Error('搜索词不能为空');
        const limit = clampLimit(options && options.recallLimit);
        const result = await ctx.mcp.call(TOOL_SEARCH, {
          query: term,
          max_itunes_results: limit,
          max_output_items: limit,
          max_feeds_to_fetch: 0
        });
        const data = payload(result);
        const podcasts = Array.isArray(data.podcasts) ? data.podcasts : [];
        return { ok: true, latencyMs: Date.now() - started, results: buildResults(podcasts, limit) };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: toSingleLine(error?.message || '搜索失败').slice(0, 300) }
        };
      }
    }
  }
};
