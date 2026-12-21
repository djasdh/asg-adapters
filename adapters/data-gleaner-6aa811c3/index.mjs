const ADAPTER = 'data-gleaner-6aa811c3';

const TOOLS = {
  company: 'datagleaner--company-enrichment-by-domain',
  domain: 'datagleaner--company-domain-finder',
  contact: 'datagleaner--website-contact-details-scraper',
};

const DOMAIN_RE = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
const EMAIL_EXACT_RE = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;
const EMAIL_SCAN_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
const AUTH_RE = /401|unauthorized|forbidden|token|auth/i;
const DOMAIN_KEYS = ['domain', 'companyDomain', 'website', 'websiteUrl', 'url', 'officialWebsite', 'homepage'];

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function collectStrings(value, out = [], depth = 0) {
  if (depth > 5 || value == null) return out;
  if (typeof value === 'string') {
    out.push(value);
    return out;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out, depth + 1);
    return out;
  }
  if (typeof value === 'object') {
    for (const item of Object.values(value)) collectStrings(item, out, depth + 1);
  }
  return out;
}

function emailsOf(record) {
  const found = new Set();
  for (const text of collectStrings(record)) {
    for (const match of text.match(EMAIL_SCAN_RE) || []) found.add(match.toLowerCase());
  }
  return [...found];
}

function hostOf(value) {
  if (typeof value !== 'string') return null;
  let text = value.trim().toLowerCase();
  if (!text) return null;
  if (!text.includes('://')) text = `https://${text}`;
  let host;
  try {
    host = new URL(text).hostname;
  } catch {
    return null;
  }
  host = host.replace(/^www\./, '');
  return DOMAIN_RE.test(host) ? host : null;
}

function recordDomain(record) {
  for (const key of DOMAIN_KEYS) {
    const domain = hostOf(record?.[key]);
    if (domain) return domain;
  }
  const company = record?.company;
  if (!isRecord(company)) return null;
  return hostOf(company.domain) || hostOf(company.website);
}

function rowsOf(payload) {
  if (Array.isArray(payload)) return payload.filter(isRecord);
  if (!isRecord(payload)) return [];
  for (const key of ['items', 'results', 'records', 'data']) {
    const value = payload[key];
    if (Array.isArray(value)) return value.filter(isRecord);
    if (isRecord(value)) {
      const nested = rowsOf(value);
      if (nested.length) return nested;
    }
  }
  return [payload];
}

function resultText(result) {
  return (result?.content || [])
    .filter((part) => part?.type === 'text')
    .map((part) => part.text)
    .join('\n');
}

function payloadOf(result) {
  if (result?.isError) {
    const message = resultText(result) || '未知错误';
    throw fail(`上游工具失败：${message}`, AUTH_RE.test(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_READ_FAILED');
  }
  if (result?.structuredContent != null) return result.structuredContent;
  const text = resultText(result);
  if (!text) throw fail('上游未返回可解析内容', 'OBJECT_READ_FAILED');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游返回内容不是 JSON', 'OBJECT_READ_FAILED');
  }
}

function pickRow(rows, domain) {
  const exact = rows.find((row) => recordDomain(row) === domain);
  if (exact) return exact;
  if (rows.length === 1) return rows[0];
  throw fail(`未找到域名 ${domain} 对应的记录`, 'OBJECT_NOT_FOUND');
}

function companyRef(domain) {
  return `${ADAPTER}@company=${domain}`;
}

function contactRef(domain) {
  return `${ADAPTER}@contact=${domain}`;
}

function emailRef(domain, email) {
  return `${ADAPTER}@email=${domain}/${encodeURIComponent(email)}`;
}

function parseRef(address) {
  const match = /^(company|contact|email)=(.+)$/.exec(address);
  if (!match) throw fail('未知地址', 'OBJECT_INVALID_REF');
  const type = match[1];
  if (type !== 'email') {
    const domain = hostOf(match[2]);
    if (!domain) throw fail('无效的域名地址', 'OBJECT_INVALID_REF');
    return { type, domain };
  }
  const slash = match[2].indexOf('/');
  if (slash < 1) throw fail('邮箱地址缺少域名或邮箱', 'OBJECT_INVALID_REF');
  const domain = hostOf(match[2].slice(0, slash));
  let email = '';
  try {
    email = decodeURIComponent(match[2].slice(slash + 1)).toLowerCase();
  } catch {
    email = '';
  }
  if (!domain || !EMAIL_EXACT_RE.test(email)) throw fail('无效的邮箱地址', 'OBJECT_INVALID_REF');
  return { type, domain, email };
}

async function readCompany(domain, ctx) {
  const result = await ctx.mcp.call(TOOLS.company, { domains: [domain] });
  const row = pickRow(rowsOf(payloadOf(result)), domain);
  return { ...row, domain };
}

async function readContactRow(domain, ctx) {
  const result = await ctx.mcp.call(TOOLS.contact, { websites: [`https://${domain}`] });
  return pickRow(rowsOf(payloadOf(result)), domain);
}

function contactData(domain, row) {
  return { ...row, domain, emails: emailsOf(row) };
}

function emailData(domain, email, row) {
  if (!emailsOf(row).includes(email)) throw fail(`网站记录中未找到邮箱 ${email}`, 'OBJECT_NOT_FOUND');
  return { domain, email, raw: row };
}

function normalizeError(error) {
  if (error?.code) return error;
  const message = error?.message || '上游读取失败';
  return fail(message, AUTH_RE.test(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_READ_FAILED');
}

function companyLinks(domain) {
  return { contact: { ref: contactRef(domain), text: '该域名的网站联系方式' } };
}

export async function resolve(address, _options, ctx) {
  try {
    const target = parseRef(address);
    if (target.type === 'company') {
      const data = await readCompany(target.domain, ctx);
      return { type: 'company', data, links: companyLinks(target.domain) };
    }
    if (target.type === 'contact') {
      const row = await readContactRow(target.domain, ctx);
      return {
        type: 'contact',
        data: contactData(target.domain, row),
        links: { company: { ref: companyRef(target.domain), text: '该公司资料' } },
      };
    }
    const row = await readContactRow(target.domain, ctx);
    return {
      type: 'email',
      data: emailData(target.domain, target.email, row),
      links: {
        company: { ref: companyRef(target.domain), text: '该公司资料' },
        contact: { ref: contactRef(target.domain), text: '该域名的网站联系方式' },
      },
    };
  } catch (error) {
    throw normalizeError(error);
  }
}

function searchLimit(options) {
  const value = Number(options?.recallLimit);
  if (!Number.isFinite(value) || value < 1) return 10;
  return Math.min(Math.floor(value), 20);
}

function matchesQuery(row, query) {
  const haystack = JSON.stringify(row).toLowerCase();
  const tokens = query.toLowerCase().split(/\s+/).filter((token) => token.length > 1);
  if (!tokens.length) return haystack.includes(query.toLowerCase());
  return tokens.some((token) => haystack.includes(token));
}

function firstString(record, keys) {
  for (const key of keys) {
    const value = record?.[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function cleanLine(value) {
  return String(value).replace(/\s+/g, ' ').trim().slice(0, 300);
}

function searchText(row, domain) {
  const name = firstString(row, ['companyName', 'name', 'company', 'title']) || domain;
  const detail = firstString(row, ['description', 'category', 'address', 'website']);
  return cleanLine(detail ? `${name} | ${domain} | ${detail}` : `${name} | ${domain}`);
}

async function runSearch(query, options, ctx) {
  const started = Date.now();
  try {
    const text = String(query ?? '').trim();
    if (!text) throw fail('查询词不能为空', 'OBJECT_INVALID_REF');
    const result = await ctx.mcp.call(TOOLS.domain, { companyName: text });
    const rows = rowsOf(payloadOf(result));
    const limit = searchLimit(options);
    const results = [];
    const seen = new Set();
    for (const row of rows) {
      const domain = recordDomain(row);
      if (!domain || seen.has(domain) || !matchesQuery(row, text)) continue;
      seen.add(domain);
      results.push({ ref: companyRef(domain), text: searchText(row, domain) });
      if (results.length >= limit) break;
    }
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: error?.message || '搜索失败' },
    };
  }
}

export const engine = {
  id: 'gateway.search:data-gleaner-6aa811c3',
  group: 'gateway.search',
  name: 'data-gleaner-6aa811c3',
  displayName: 'Data Gleaner 公司官网与联系方式',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Apify', 'OpenAI'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      return runSearch(query, options, ctx);
    },
  },
};
