const ID = 'qusou-telegram-search-intelligence-8d2f764a';
const SEARCH_ENGINE_ID = `gateway.search:${ID}`;

function fail(message, code) {
  const err = new Error(message);
  if (code) err.code = code;
  return err;
}

function errorText(result) {
  if (Array.isArray(result && result.content)) {
    const text = result.content.map((item) => (item && item.text) || '').join(' ').trim();
    if (text) return text.slice(0, 200);
  }
  return '上游工具返回错误';
}

async function callTool(ctx, tool, args) {
  const result = await ctx.mcp.call(tool, args);
  if (!result) throw fail('上游无响应', 'UPSTREAM_ERROR');
  if (result.isError) throw fail(`上游工具错误：${errorText(result)}`, 'UPSTREAM_ERROR');
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = Array.isArray(result.content)
    ? result.content.map((item) => (item && item.text) || '').join('\n')
    : '';
  if (!text) throw fail('上游返回为空', 'UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function listFrom(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return [];
  for (const key of ['channels', 'results', 'items', 'posts', 'trends', 'data']) {
    if (Array.isArray(data[key])) return data[key];
  }
  return [];
}

function normalizeUsername(raw) {
  if (!raw || typeof raw !== 'object') return '';
  let value = raw.username ?? raw.channel_username ?? raw.handle ?? '';
  if (!value && typeof raw.url === 'string') {
    const match = /t\.me\/([A-Za-z0-9_]{3,64})/.exec(raw.url);
    if (match) value = match[1];
  }
  return String(value).replace(/^@/, '').trim();
}

function findChannel(data, username) {
  const target = username.toLowerCase();
  for (const raw of listFrom(data)) {
    if (normalizeUsername(raw).toLowerCase() === target) return raw;
  }
  return null;
}

function channelRef(username) {
  return `${ID}@channel=${username}`;
}

function sanitize(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function toResult(raw) {
  const username = normalizeUsername(raw);
  if (!username) return null;
  const title = sanitize(raw.title || raw.name || username);
  const desc = sanitize(raw.description || raw.summary || '');
  const members = raw.members != null ? `成员 ${raw.members}` : '';
  const text = [title, `@${username}`, desc, members].filter(Boolean).join(' · ');
  return { ref: channelRef(username), text: sanitize(text) };
}

function clampLimit(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 8;
  return Math.min(20, Math.max(1, Math.floor(n)));
}

async function resolveChannel(address, ctx) {
  const match = /^channel=(@?[A-Za-z0-9_]{3,64})$/.exec(address);
  if (!match) throw fail('未知的频道地址', 'OBJECT_INVALID_REF');
  const username = match[1].replace(/^@/, '');
  const data = await callTool(ctx, 'search_telegram_channels', { query: username, limit: 20 });
  const found = findChannel(data, username);
  if (!found) throw fail('未找到该公开频道', 'OBJECT_NOT_FOUND');
  return { type: 'channel', data: { ...found, username } };
}

async function resolveTrend(address, ctx) {
  const match = /^trend=(.{1,100})$/.exec(address);
  if (!match) throw fail('未知的趋势地址', 'OBJECT_INVALID_REF');
  const keyword = match[1].trim();
  if (!keyword) throw fail('趋势关键词不能为空', 'OBJECT_INVALID_REF');
  const data = await callTool(ctx, 'get_keyword_trends', { keyword });
  if (data == null || (Array.isArray(data) && data.length === 0)) {
    throw fail('未找到该关键词的趋势数据', 'OBJECT_NOT_FOUND');
  }
  return { type: 'trend', data };
}

export async function resolve(address, { signal, version }, ctx) {
  if (typeof address !== 'string' || !address) throw fail('未知地址', 'OBJECT_INVALID_REF');
  if (address.startsWith('channel=')) return resolveChannel(address, ctx);
  if (address.startsWith('trend=')) return resolveTrend(address, ctx);
  throw fail('未知地址', 'OBJECT_INVALID_REF');
}

export const engine = {
  id: SEARCH_ENGINE_ID,
  group: 'gateway.search',
  name: 'qusou-telegram-search',
  displayName: 'QuSou Telegram 频道搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['AI 工具', 'Python 编程', '影视资源']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = sanitize(query);
        if (!q) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'input', message: '查询词不能为空' }
          };
        }
        const limit = clampLimit(options && options.recallLimit);
        const data = await callTool(ctx, 'search_telegram_channels', { query: q, limit });
        const results = listFrom(data)
          .map(toResult)
          .filter(Boolean)
          .slice(0, limit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: err && err.message ? err.message : '搜索失败' }
        };
      }
    }
  }
};
