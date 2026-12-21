const ADAPTER_ID = 'innerfetch-91825907';

function codedError(message, code, cause) {
  const error = new Error(message);
  if (code) error.code = code;
  if (cause !== undefined) error.cause = cause;
  return error;
}

function invalidRef() {
  return codedError('无效的 Innerfetch 地址', 'OBJECT_INVALID_REF');
}

function notFound(label) {
  return codedError(`${label}不存在或没有公开数据`, 'OBJECT_NOT_FOUND');
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function cleanText(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function collectText(result) {
  const items = Array.isArray(result?.content) ? result.content : [];
  const parts = [];
  for (const item of items) {
    if (item?.type === 'text' && typeof item.text === 'string' && item.text.trim()) {
      parts.push(item.text.trim());
    }
  }
  return parts.join('\n').trim();
}

function classifyUpstream(message) {
  const text = String(message || '');
  if (/unauthor|forbidden|api[\s_-]*key|authentication|401|403/i.test(text)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/not[\s_-]*found|no such|unknown|404|does not exist|no (?:company|profile|email|record)/i.test(text)) {
    return 'OBJECT_NOT_FOUND';
  }
  return undefined;
}

function parsePayload(result) {
  if (result?.structuredContent != null) return result.structuredContent;
  const text = collectText(result);
  if (!text) throw codedError('Innerfetch 未返回可解析内容');
  try {
    return JSON.parse(text);
  } catch {
    throw codedError('Innerfetch 返回了无法解析的文本');
  }
}

async function callUpstream(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    const message = String(error?.message ?? error ?? 'Innerfetch 调用失败');
    throw codedError(message, classifyUpstream(message), error);
  }
  if (result?.isError) {
    const message = collectText(result) || 'Innerfetch 调用失败';
    throw codedError(message, classifyUpstream(message));
  }
  return parsePayload(result);
}

function ensureObjectData(data, label) {
  if (!isRecord(data)) {
    if (data == null) throw notFound(label);
    throw codedError('上游返回的对象格式异常');
  }
  if (data.found === false || data.exists === false) throw notFound(label);
  if (Object.keys(data).length === 0) throw notFound(label);
  return data;
}

function normalizeDomain(value) {
  let host = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!host) return null;
  if (host.includes('://')) {
    try {
      host = new URL(host).hostname;
    } catch {
      return null;
    }
  }
  host = host.replace(/^www\./, '').replace(/\.$/, '').split('/')[0];
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)) return null;
  return host.length <= 253 ? host : null;
}

function parseCompanyRef(address) {
  const match = /^company=(.+)$/.exec(address);
  if (!match) throw invalidRef();
  const domain = normalizeDomain(match[1]);
  if (!domain) throw invalidRef();
  return domain;
}

function parseEmailRef(address) {
  const match = /^email=([^\s@]+)@([^\s@]+)$/.exec(address);
  if (!match) throw invalidRef();
  const domain = normalizeDomain(match[2]);
  if (!domain || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i.test(match[1])) throw invalidRef();
  return `${match[1].toLowerCase()}@${domain}`;
}

function parseProfileRef(address) {
  const match = /^profile=(https?:\/\/\S+)$/i.exec(address);
  if (!match) throw invalidRef();
  let url;
  try {
    url = new URL(match[1]);
  } catch {
    throw invalidRef();
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw invalidRef();
  return url.href;
}

function findRows(data) {
  if (Array.isArray(data)) return data;
  if (!isRecord(data)) return [];
  for (const key of ['results', 'companies', 'items']) {
    if (Array.isArray(data[key])) return data[key];
  }
  if (isRecord(data.data)) return findRows(data.data);
  return [];
}

function rowDomain(row) {
  if (typeof row === 'string') return normalizeDomain(row);
  if (!isRecord(row)) return null;
  for (const key of ['domain', 'company_domain', 'website', 'url', 'company_url']) {
    const domain = normalizeDomain(row[key]);
    if (domain) return domain;
  }
  return null;
}

function rowTitle(row, domain) {
  if (!isRecord(row)) return domain;
  for (const key of ['name', 'company_name', 'title']) {
    const title = cleanText(row[key]);
    if (title) return title;
  }
  return domain;
}

function rowSummary(row) {
  if (!isRecord(row)) return '';
  for (const key of ['description', 'summary', 'tagline', 'snippet']) {
    const summary = cleanText(row[key]);
    if (summary) return summary;
  }
  return '';
}

function formatSearchText(title, domain, summary) {
  return `${title} · ${domain}${summary ? ` — ${summary}` : ''}`;
}

function toSearchResults(rows, limit) {
  const results = [];
  const seen = new Set();
  for (const row of rows) {
    const domain = rowDomain(row);
    if (!domain || seen.has(domain)) continue;
    seen.add(domain);
    const title = rowTitle(row, domain);
    const summary = rowSummary(row);
    results.push({
      ref: `${ADAPTER_ID}@company=${domain}`,
      text: formatSearchText(title, domain, summary)
    });
    if (results.length >= limit) break;
  }
  return results;
}

function searchLimit(options) {
  const requested = Number(options?.recallLimit);
  if (Number.isFinite(requested) && requested > 0) return Math.min(Math.floor(requested), 50);
  return 10;
}

function errorMessage(error, fallback) {
  if (error && typeof error.message === 'string' && error.message) return error.message;
  return fallback;
}

export async function resolve(address, { signal, version }, ctx) {
  const ref = String(address ?? '').trim();
  if (ref.startsWith('company=')) {
    const domain = parseCompanyRef(ref);
    const data = ensureObjectData(await callUpstream(ctx, 'company_details', { domain }), '公司');
    return { type: 'company', data };
  }
  if (ref.startsWith('email=')) {
    const email = parseEmailRef(ref);
    const data = ensureObjectData(await callUpstream(ctx, 'work_email_lookup', { email }), '工作邮箱');
    return { type: 'email', data };
  }
  if (ref.startsWith('profile=')) {
    const url = parseProfileRef(ref);
    const data = ensureObjectData(await callUpstream(ctx, 'profile_lookup', { url }), '人物资料');
    return { type: 'profile', data };
  }
  throw invalidRef();
}

export const engine = {
  id: 'gateway.search:innerfetch-91825907',
  group: 'gateway.search',
  name: 'innerfetch',
  displayName: 'Innerfetch 企业搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['B2B payments company', 'AI infrastructure startups']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const q = cleanText(query);
      if (!q) {
        return {
          ok: false,
          latencyMs: 0,
          error: { kind: 'api', message: '查询不能为空' }
        };
      }
      try {
        const data = await callUpstream(ctx, 'company_search', { query: q });
        const results = toSearchResults(findRows(data), searchLimit(options));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: errorMessage(error, 'Innerfetch 搜索失败') }
        };
      }
    }
  }
};
