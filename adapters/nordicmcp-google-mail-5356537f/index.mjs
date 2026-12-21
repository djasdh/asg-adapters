const ADAPTER_ID = 'nordicmcp-google-mail-5356537f';
const REF_RE = /^message=([A-Za-z0-9_-]{1,128})$/;
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

function textContent(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const item = content.find((entry) => entry?.type === 'text');
  return typeof item?.text === 'string' ? item.text : '';
}

function extractData(result) {
  if (result?.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = textContent(result);
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function errorMessage(result) {
  const data = extractData(result);
  const candidate = data?.error?.message ?? data?.message ?? data?.error ?? data?.text;
  if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  return textContent(result).trim() || '上游返回错误';
}

function resolveError(result) {
  const message = errorMessage(result);
  if (/(401|403|unauthori[sz]ed|oauth|invalid[_\s-]?token|token|credential)/i.test(message)) {
    return Object.assign(new Error('需要有效的 NordicMCP 令牌与 Google 授权：' + message), {
      code: 'OBJECT_AUTH_REQUIRED',
    });
  }
  if (/(404|not[_\s-]?found|does not exist)/i.test(message)) {
    return Object.assign(new Error('邮件不存在：' + message), { code: 'OBJECT_NOT_FOUND' });
  }
  return new Error('读取邮件失败：' + message);
}

function normalizeMessage(id, raw) {
  const base = raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...raw } : {};
  const resolvedId = base.id ?? base.messageId ?? id;
  if (typeof base.content !== 'string' && typeof raw?.text === 'string') {
    base.content = raw.text;
  }
  if (typeof base.content !== 'string' && typeof raw === 'string') {
    base.content = raw;
  }
  return { ...base, id: String(resolvedId) };
}

function listFrom(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return [];
  for (const key of ['messages', 'items', 'emails', 'results', 'data']) {
    if (Array.isArray(data[key])) return data[key];
  }
  return [];
}

function clean(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function toSearchResult(item) {
  if (!item || typeof item !== 'object') return null;
  const id = item.id ?? item.messageId;
  if (typeof id !== 'string' || !ID_RE.test(id)) return null;
  const parts = [item.subject, item.from, item.to, item.date, item.snippet]
    .map(clean)
    .filter(Boolean);
  const text = parts.length ? parts.join(' · ') : 'Gmail 邮件 ' + id;
  return {
    ref: ADAPTER_ID + '@message=' + id,
    text,
  };
}

function searchError(message) {
  return { kind: 'api', message: String(message || '搜索失败') };
}

export async function resolve(address, _options, ctx) {
  const match = REF_RE.exec(address);
  if (!match) {
    throw Object.assign(new Error('未知邮件地址'), { code: 'OBJECT_INVALID_REF' });
  }
  const id = match[1];
  const result = await ctx.mcp.call('nordicmcp_google_mail_message', { messageId: id });
  if (result?.isError) throw resolveError(result);
  return { type: 'message', data: normalizeMessage(id, extractData(result)) };
}

export const engine = {
  id: 'gateway.search:nordicmcp-google-mail-5356537f',
  group: 'gateway.search',
  name: 'nordicmcp-google-mail',
  displayName: 'Gmail 邮件搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['from:alice@example.com invoice', 'is:unread label:inbox'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const q = String(query ?? '').trim();
      if (!q) return { ok: true, latencyMs: Date.now() - started, results: [] };
      const requested = Number(options?.recallLimit);
      const limit = Math.min(Math.max(Number.isFinite(requested) ? Math.floor(requested) : 10, 1), 50);
      try {
        const result = await ctx.mcp.call('nordicmcp_google_mail_search', {
          query: q,
          maxResults: limit,
        });
        if (result?.isError) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: searchError(errorMessage(result)),
          };
        }
        const results = [];
        for (const item of listFrom(extractData(result))) {
          const row = toSearchResult(item);
          if (row) results.push(row);
          if (results.length >= limit) break;
        }
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: searchError(error?.message ?? '搜索失败'),
        };
      }
    },
  },
};
