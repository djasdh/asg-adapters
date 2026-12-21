const ADAPTER = 'inboxy-b30c61a1';
const NOT_FOUND = /not.?found|no such|404/i;
const AUTH = /unauthor|forbidden|invalid.*(key|token)|401|403/i;
const SINGLE_KEYS = ['message', 'mail', 'email', 'feed', 'article', 'item', 'data', 'result'];
const LIST_KEYS = ['messages', 'mails', 'emails', 'feeds', 'subscriptions', 'articles', 'items', 'results', 'data'];
const ID_KEYS = ['id', '_id', 'message_id', 'mail_id', 'feed_id', 'article_id', 'uid', 'slug'];

function fail(message, code) {
  const err = new Error(message);
  if (code) err.code = code;
  return err;
}

function textOf(r) {
  const c = r?.content?.find?.(x => x?.type === 'text') ?? r?.content?.[0];
  return typeof c?.text === 'string' ? c.text : '';
}

async function callUpstream(ctx, tool, args) {
  const r = await ctx.mcp.call(tool, args);
  if (r?.isError) {
    const msg = textOf(r);
    if (AUTH.test(msg)) throw fail('需要有效的 inboxy API 凭据', 'OBJECT_AUTH_REQUIRED');
    if (NOT_FOUND.test(msg)) throw fail('上游未找到该对象', 'OBJECT_NOT_FOUND');
    throw fail(msg || `上游工具 ${tool} 调用失败`);
  }
  if (r?.structuredContent != null) return r.structuredContent;
  const text = textOf(r);
  if (!text) return {};
  try { return JSON.parse(text); } catch { return { text }; }
}

function unwrap(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return data;
  for (const k of SINGLE_KEYS) {
    const v = data[k];
    if (v && typeof v === 'object' && !Array.isArray(v)) return v;
  }
  return data;
}

function toList(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return [];
  for (const k of LIST_KEYS) {
    if (Array.isArray(data[k])) return data[k];
  }
  return [];
}

function idOf(obj) {
  if (!obj || typeof obj !== 'object') return null;
  for (const k of ID_KEYS) {
    if (obj[k] != null && typeof obj[k] !== 'object') return String(obj[k]);
  }
  return null;
}

function parseRef(address, type) {
  const m = new RegExp(`^${type}=([^\\s=]+)$`).exec(String(address ?? ''));
  if (!m) throw fail('未知地址', 'OBJECT_INVALID_REF');
  try { return decodeURIComponent(m[1]); } catch { return m[1]; }
}

function requireObject(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Object.keys(data).length) {
    throw fail('上游返回的对象为空', 'OBJECT_NOT_FOUND');
  }
  return data;
}

async function resolveEmail(address, ctx) {
  const id = parseRef(address, 'email');
  const raw = await callUpstream(ctx, 'mail_read', { id });
  return { type: 'email', data: requireObject(unwrap(raw)) };
}

async function resolveFeed(address, ctx) {
  const id = parseRef(address, 'feed');
  const raw = await callUpstream(ctx, 'feed_list', {});
  const found = toList(raw).find(x => idOf(x) === id);
  if (!found) throw fail('未找到该 RSS 订阅', 'OBJECT_NOT_FOUND');
  return { type: 'feed', data: found };
}

async function resolveRssFeed(address, ctx) {
  const id = parseRef(address, 'rss-feed');
  const raw = await callUpstream(ctx, 'article_read', { id });
  const data = requireObject(unwrap(raw));
  if (data.feed_id == null) return { type: 'rss-feed', data };
  const link = {
    ref: `${ADAPTER}@feed=${encodeURIComponent(String(data.feed_id))}`,
    text: '所属 RSS 订阅'
  };
  return { type: 'rss-feed', data, links: { feed: link } };
}

export async function resolve(address, _opts, ctx) {
  const type = String(address ?? '').split('=')[0];
  if (type === 'email') return resolveEmail(address, ctx);
  if (type === 'feed') return resolveFeed(address, ctx);
  if (type === 'rss-feed') return resolveRssFeed(address, ctx);
  throw fail('未知地址', 'OBJECT_INVALID_REF');
}

function summarizeMail(m) {
  if (!m || typeof m !== 'object') return '';
  return [m.subject ?? m.title, m.from ?? m.sender, m.snippet ?? m.preview ?? m.summary ?? m.text ?? m.body]
    .filter(x => typeof x === 'string' && x.trim())
    .map(x => x.replace(/\s+/g, ' ').trim())
    .join(' | ')
    .slice(0, 400);
}

export const engine = {
  id: 'gateway.search:inboxy-b30c61a1',
  group: 'gateway.search',
  name: 'inboxy',
  displayName: 'inboxy 邮件搜索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['from:newsletter', '最近的账单邮件', 'unread invoice']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const limit = Number(options?.recallLimit) > 0 ? Number(options.recallLimit) : 10;
        const raw = await callUpstream(ctx, 'mail_search', { query: String(query ?? ''), limit });
        const results = [];
        for (const row of toList(raw)) {
          const id = idOf(row);
          const text = summarizeMail(row);
          if (id && text) results.push({ ref: `${ADAPTER}@email=${encodeURIComponent(id)}`, text });
          if (results.length >= limit) break;
        }
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (e) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: e?.message || '搜索失败' }
        };
      }
    }
  }
};
