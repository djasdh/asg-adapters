const ADAPTER_ID = 'kalamos-linkedin-posts-in-your-own-v-3dbcb8cb';
const ENGINE_NAME = 'kalamos-linkedin-posts';
const LINKEDIN_HOST = /(^|\.)(linkedin\.com|lnkd\.in)$/i;
const AUTH_HINT = /(oauth|unauthor|forbidden|sign[ -]?in|not signed|token|scope|401|403|authentication|plan)/i;
const URL_KEYS = ['url', 'post_url', 'linkedin_url', 'permalink', 'link'];
const TEXT_KEYS = ['text', 'content', 'snippet', 'excerpt', 'summary', 'title'];
const LIST_KEYS = ['posts', 'results', 'items', 'data'];

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function textOf(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function upstreamMessage(result) {
  return textOf(result) || 'Kalamos 未返回错误说明';
}

function unpack(result) {
  if (result && result.structuredContent != null) return result.structuredContent;
  const text = textOf(result);
  if (!text) throw fail('OBJECT_UPSTREAM_ERROR', 'Kalamos 返回了空响应');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('OBJECT_UPSTREAM_ERROR', 'Kalamos 返回了无法解析的响应');
  }
}

function normalizeUpstreamError(error) {
  const message = error && error.message ? error.message : String(error);
  const code = AUTH_HINT.test(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR';
  return Object.assign(new Error(message), { code });
}

async function callUpstream(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    throw normalizeUpstreamError(error);
  }
  if (result && result.isError) {
    throw normalizeUpstreamError(new Error(upstreamMessage(result)));
  }
  return unpack(result);
}

function normalizeLinkedInUrl(raw) {
  if (typeof raw !== 'string') return null;
  let parsed;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || !LINKEDIN_HOST.test(parsed.hostname)) return null;
  return parsed.toString();
}

function targetUrl(address, prefix) {
  if (!address.startsWith(prefix)) throw fail('OBJECT_INVALID_REF', '未知地址');
  let decoded;
  try {
    decoded = decodeURIComponent(address.slice(prefix.length));
  } catch {
    throw fail('OBJECT_INVALID_REF', '地址编码无效');
  }
  const url = normalizeLinkedInUrl(decoded);
  if (!url) throw fail('OBJECT_INVALID_REF', '需要 https 的 LinkedIn 链接');
  return url;
}

async function resolvePost(address, ctx) {
  const url = targetUrl(address, 'post=url:');
  const data = await callUpstream(ctx, 'kalamos_fetch_post', { url });
  if (!isRecord(data)) throw fail('OBJECT_NOT_FOUND', '上游没有返回帖子对象');
  return { type: 'post', data };
}

async function resolveComment(address, ctx) {
  const url = targetUrl(address, 'comment=url:');
  const data = await callUpstream(ctx, 'kalamos_fetch_post_comments', { url });
  if (!isRecord(data)) throw fail('OBJECT_NOT_FOUND', '上游没有返回评论对象');
  return { type: 'comment', data };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw fail('OBJECT_INVALID_REF', '地址必须是字符串');
  if (address.startsWith('post=url:')) return resolvePost(address, ctx);
  if (address.startsWith('comment=url:')) return resolveComment(address, ctx);
  throw fail('OBJECT_INVALID_REF', '未知地址');
}

function asItems(payload) {
  if (Array.isArray(payload)) return payload;
  if (!isRecord(payload)) return [];
  for (const key of LIST_KEYS) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  return [];
}

function firstString(record, keys) {
  if (!isRecord(record)) return '';
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function itemUrl(item) {
  if (typeof item === 'string') return normalizeLinkedInUrl(item);
  if (!isRecord(item)) return null;
  const direct = firstString(item, URL_KEYS);
  const nested = isRecord(item.last_post) ? firstString(item.last_post, URL_KEYS) : '';
  return normalizeLinkedInUrl(direct || nested);
}

function itemAuthor(item) {
  if (!isRecord(item)) return '';
  const direct = firstString(item, ['author_name', 'post_author', 'author']);
  if (direct) return direct;
  return isRecord(item.author) ? firstString(item.author, ['name', 'full_name', 'headline']) : '';
}

function itemText(item) {
  return firstString(item, TEXT_KEYS);
}

function toSearchResult(item) {
  const url = itemUrl(item);
  if (!url) return null;
  const author = oneLine(itemAuthor(item));
  const text = oneLine(itemText(item));
  const lead = [author, text].filter(Boolean).join(': ') || 'LinkedIn 帖子';
  return {
    ref: `${ADAPTER_ID}@post=url:${encodeURIComponent(url)}`,
    text: oneLine(`${lead} (${url})`)
  };
}

function recallLimit(options) {
  const value = Number(options && options.recallLimit);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 10;
}

export const engine = {
  id: 'gateway.search:kalamos-linkedin-posts',
  group: 'gateway.search',
  name: ENGINE_NAME,
  displayName: 'Kalamos LinkedIn 帖子搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['bootstrapped SaaS founder lessons']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        if (options && options.signal && options.signal.aborted) throw new Error('搜索已取消');
        const q = oneLine(query);
        if (!q) throw new Error('查询不能为空');
        const payload = await callUpstream(ctx, 'kalamos_search_posts', { query: q });
        const results = asItems(payload)
          .map(toSearchResult)
          .filter(Boolean)
          .slice(0, recallLimit(options));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error.message || '搜索失败' }
        };
      }
    }
  }
};
