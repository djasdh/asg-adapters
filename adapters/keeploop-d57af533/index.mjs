const SOURCE_SEARCH_MAIL = 'keeploop_search_mail';
const SOURCE_GET_EMAIL = 'keeploop_get_email';
const ADAPTER_ID = 'keeploop-d57af533';
const ENGINE_NAME = 'keeploop-d57af533';

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function contentText(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  return parts
    .map((part) => (part && typeof part.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join(' ');
}

function parseContent(result) {
  const text = contentText(result);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function classify(message) {
  if (/auth|sign.?in|login|unauthor|token|forbidden|permission/i.test(message)) return 'OBJECT_AUTH_REQUIRED';
  if (/not.?found|no such|does not exist|missing/i.test(message)) return 'OBJECT_NOT_FOUND';
  return undefined;
}

function payload(result) {
  if (!result) throw fail('Keeploop 上游无响应', 'OBJECT_NOT_FOUND');
  if (result.isError) {
    const message = contentText(result) || 'Keeploop 上游返回错误';
    throw fail(message, classify(message));
  }
  const data = result.structuredContent ?? parseContent(result);
  if (data == null) throw fail('Keeploop 返回为空', 'OBJECT_NOT_FOUND');
  return data;
}

function valueText(value) {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number') return String(value);
  if (value && typeof value === 'object') return valueText(value.name ?? value.address ?? value.email ?? '');
  return '';
}

function mailIdOf(item) {
  if (!item || typeof item !== 'object') return null;
  return valueText(item.mail_id ?? '') || null;
}

function summarize(item) {
  const parts = [item.sender, item.subject, item.snippet ?? item.preview, item.date]
    .map(valueText)
    .filter(Boolean);
  return parts.join(' | ').replace(/\s+/g, ' ').trim();
}

function resultArray(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return null;
  for (const key of ['results', 'mails', 'emails', 'items', 'messages']) {
    if (Array.isArray(data[key])) return data[key];
  }
  const found = Object.values(data).find((value) => Array.isArray(value));
  return found ?? null;
}

function recallLimit(options) {
  const value = Number(options?.recallLimit);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 20;
}

function toResults(items, limit) {
  const results = [];
  for (const item of items) {
    const id = mailIdOf(item);
    if (!id) continue;
    const text = summarize(item) || `邮件 ${id}`;
    results.push({ ref: `${ADAPTER_ID}@email=${id}`, text: `${text} [mail_id=${id}]` });
    if (results.length >= limit) break;
  }
  return results;
}

export async function resolve(address, { signal }, ctx) {
  const match = /^email=([^\s@]+)$/.exec(address);
  if (!match) throw fail('未知地址', 'OBJECT_INVALID_REF');
  const result = await ctx.mcp.call(SOURCE_GET_EMAIL, { mail_id: match[1] }, { signal });
  const data = payload(result);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw fail('邮件内容格式无法解析', 'OBJECT_NOT_FOUND');
  }
  return { type: 'email', data };
}

export const engine = {
  id: `gateway.search:${ENGINE_NAME}`,
  group: 'gateway.search',
  name: ENGINE_NAME,
  displayName: 'Keeploop 邮件',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['invoice', 'budget review', 'project update']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const subject = typeof query === 'string' ? query.trim() : '';
        if (!subject) {
          return { ok: false, latencyMs: 0, error: { kind: 'api', message: '查询不能为空' } };
        }
        const result = await ctx.mcp.call(SOURCE_SEARCH_MAIL, { subject }, { signal: options?.signal });
        const data = payload(result);
        const items = resultArray(data);
        if (!items) throw fail('邮件搜索结果格式无法识别');
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: toResults(items, recallLimit(options))
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || '搜索失败' }
        };
      }
    }
  }
};
