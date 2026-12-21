const ADAPTER_ID = 'linkmcp-hosted-linkedin-868b1d60';
const PROFILE_KEYS = ['profileUrl', 'profile_url', 'publicProfileUrl', 'linkedinUrl', 'url', 'profileLink'];

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function classifyMessage(message) {
  const text = String(message || '').toLowerCase();
  if (/not found|no (profile|company|user)|could not find|cannot find|does not exist/.test(text)) {
    return 'OBJECT_NOT_FOUND';
  }
  if (/auth|unauthor|token|access key|sign in|login|log in|connected|connect your|paid|trial|subscription|plan|oauth|forbidden|401|403/.test(text)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  return 'UPSTREAM_ERROR';
}

function contentText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .map((part) => (part && typeof part.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join('\n')
    .trim();
}

function readData(result) {
  if (result && result.isError) {
    const message = contentText(result) || '上游工具调用失败';
    throw fail(classifyMessage(message), message);
  }
  if (result && result.structuredContent != null) return result.structuredContent;
  const text = contentText(result);
  if (!text) throw fail('UPSTREAM_ERROR', '上游未返回内容');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function extractMessage(data) {
  if (typeof data === 'string') return data.replace(/\s+/g, ' ').trim();
  if (!data || typeof data !== 'object') return '';
  for (const key of ['error', 'message', 'detail']) {
    if (typeof data[key] === 'string' && data[key].trim()) {
      return data[key].replace(/\s+/g, ' ').trim();
    }
  }
  return '';
}

async function callData(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    const message = error && error.message ? String(error.message) : '上游调用失败';
    throw fail((error && error.code) || classifyMessage(message), message);
  }
  return readData(result);
}

function decodeValue(raw, label) {
  try {
    const value = decodeURIComponent(raw);
    if (!value || /[\r\n]/.test(value)) throw new Error('empty');
    return value;
  } catch {
    throw fail('OBJECT_INVALID_REF', `无效的${label}`);
  }
}

function normalizeProfileUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw.replace(/^\/+/, '')}`;
  let url;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (!(host === 'linkedin.com' || host.endsWith('.linkedin.com'))) return null;
  const match = /^\/in\/([^/?#]+)\/?$/.exec(url.pathname);
  if (!match) return null;
  return `https://www.linkedin.com/in/${match[1]}`;
}

function profileUrlOf(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return null;
  for (const key of PROFILE_KEYS) {
    const url = normalizeProfileUrl(record[key]);
    if (url) return url;
  }
  return null;
}

function collectProfiles(root) {
  const found = new Map();
  const seen = new Set();
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== 'object' || seen.has(node)) continue;
    seen.add(node);
    if (Array.isArray(node)) {
      for (const item of node) stack.push(item);
      continue;
    }
    const url = profileUrlOf(node);
    if (url && !found.has(url)) found.set(url, node);
    for (const value of Object.values(node)) {
      if (value && typeof value === 'object') stack.push(value);
    }
  }
  return Array.from(found.entries());
}

function textValue(value) {
  if (typeof value === 'string') return value.replace(/\s+/g, ' ').trim();
  if (Array.isArray(value)) {
    return value.map(textValue).filter(Boolean).join(' ');
  }
  if (value && typeof value === 'object') {
    for (const key of ['name', 'title', 'text', 'headline']) {
      const text = textValue(value[key]);
      if (text) return text;
    }
  }
  return '';
}

function candidateText(record, url) {
  const slug = url.split('/in/')[1] || 'LinkedIn 用户';
  const name = textValue(record.name) || textValue(record.fullName) || slug;
  const headline = textValue(record.headline) || textValue(record.title) || textValue(record.currentPosition);
  const company = textValue(record.company) || textValue(record.companyName) || textValue(record.currentCompany);
  const location = textValue(record.location);
  const parts = [name, headline, company, location].filter(Boolean);
  return Array.from(new Set(parts)).join(' | ').replace(/\s+/g, ' ').slice(0, 600);
}

async function resolveProfile(raw, ctx) {
  const decoded = decodeValue(raw, '个人主页地址');
  const url = normalizeProfileUrl(decoded);
  if (!url) throw fail('OBJECT_INVALID_REF', 'profile 需要 LinkedIn /in/ 个人主页 URL');
  const data = await callData(ctx, 'linkedin_get_profile', { identifier: url });
  return { type: 'profile', data };
}

async function resolveCompany(raw, ctx) {
  const identifier = decodeValue(raw, '公司标识').trim();
  if (!identifier) throw fail('OBJECT_INVALID_REF', 'company 标识不能为空');
  const data = await callData(ctx, 'linkedin_get_company', { identifier });
  if (Array.isArray(data)) {
    throw fail('OBJECT_AMBIGUOUS', '上游返回了多个公司候选，请改用更精确的公司 URL 或 slug');
  }
  return { type: 'company', data };
}

export async function resolve(address, _meta, ctx) {
  const match = /^(profile|company|user)=(.+)$/.exec(String(address || ''));
  if (!match) throw fail('OBJECT_INVALID_REF', '不支持的地址');
  const raw = match[2];
  if (match[1] === 'profile') return resolveProfile(raw, ctx);
  if (match[1] === 'company') return resolveCompany(raw, ctx);
  if (raw !== 'me') throw fail('OBJECT_INVALID_REF', 'user 仅支持 user=me');
  const data = await callData(ctx, 'linkedin_who_am_i', {});
  return { type: 'user', data };
}

function recallLimit(options) {
  const value = Number(options && options.recallLimit);
  if (!Number.isFinite(value) || value <= 0) return 10;
  return Math.min(Math.floor(value), 50);
}

export const engine = {
  id: 'gateway.search:linkmcp',
  group: 'gateway.search',
  name: 'linkmcp',
  displayName: 'LinkMCP 人物搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['VP Sales SaaS Berlin']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = String(query == null ? '' : query).replace(/\s+/g, ' ').trim();
        if (!q) throw fail('SEARCH_INVALID_QUERY', '搜索词不能为空');
        const limit = recallLimit(options);
        const args = { keywords: q };
        const location = options && typeof options.location === 'string' ? options.location.trim() : '';
        if (location) args.location = location;
        const data = await callData(ctx, 'linkedin_search_people', args);
        const pairs = collectProfiles(data).slice(0, limit);
        if (!pairs.length) {
          throw fail('SEARCH_EMPTY', extractMessage(data) || '搜索未返回可定位的 LinkedIn 个人主页');
        }
        const results = pairs.map(([url, record]) => ({
          ref: `${ADAPTER_ID}@profile=${encodeURIComponent(url)}`,
          text: candidateText(record, url)
        }));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        const message = String(error && error.message ? error.message : '搜索失败')
          .replace(/\s+/g, ' ')
          .slice(0, 500);
        return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message } };
      }
    }
  }
};
