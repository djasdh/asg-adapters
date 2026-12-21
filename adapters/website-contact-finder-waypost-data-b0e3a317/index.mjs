const ADAPTER_ID = 'website-contact-finder-waypost-data-b0e3a317';
const TOOL_NAME = 'waypost-data--website-contact-finder';
const REF_PREFIX = `${ADAPTER_ID}@`;

const DOMAIN_RE = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const AUTH_RE = /unauthori[sz]ed|forbidden|401|403|api token|authorization|oauth/i;

const ROW_CONTAINERS = [
  'items',
  'results',
  'rows',
  'records',
  'datasetItems',
  'data',
  'output',
  'result'
];

const ROW_DOMAIN_KEYS = [
  'domain',
  'hostname',
  'host',
  'website',
  'websiteUrl',
  'url',
  'inputUrl',
  'startUrl',
  'rootUrl',
  'finalUrl',
  'sourceUrl'
];

const EMAIL_KEYS = [
  'emails',
  'businessEmails',
  'contactEmails',
  'emailAddresses',
  'publicEmails',
  'email'
];

const PHONE_KEYS = [
  'phones',
  'phoneNumbers',
  'businessPhones',
  'contactPhones',
  'phone',
  'phoneNumber',
  'telephone',
  'tel'
];

const SOCIAL_KEYS = [
  'socials',
  'socialLinks',
  'socialProfiles',
  'socialMedia',
  'social'
];

const WEBSITE_KEYS = [
  'website',
  'websiteUrl',
  'url',
  'inputUrl',
  'startUrl',
  'rootUrl',
  'finalUrl',
  'sourceUrl'
];

const NAME_KEYS = ['companyName', 'businessName', 'name', 'title'];

const ROW_SIGNAL_KEYS = [
  ...ROW_DOMAIN_KEYS,
  ...EMAIL_KEYS,
  ...PHONE_KEYS,
  ...SOCIAL_KEYS
];

const PLATFORMS = [
  { host: 'linkedin.com', name: 'linkedin' },
  { host: 'facebook.com', name: 'facebook' },
  { host: 'instagram.com', name: 'instagram' },
  { host: 'twitter.com', name: 'x' },
  { host: 'x.com', name: 'x' },
  { host: 'youtube.com', name: 'youtube' },
  { host: 'tiktok.com', name: 'tiktok' },
  { host: 'github.com', name: 'github' },
  { host: 'pinterest.com', name: 'pinterest' }
];

function fail(message, code = 'UPSTREAM_ERROR') {
  return Object.assign(new Error(message), { code });
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function hostFromValue(raw) {
  if (!raw.includes('://')) return raw;
  try {
    return new URL(raw).hostname;
  } catch {
    return null;
  }
}

function stripHostDecorations(host) {
  return host
    .replace(/^www\./, '')
    .replace(/[/?#].*$/, '')
    .replace(/:\d+$/, '')
    .replace(/\.$/, '');
}

function normalizeDomain(value) {
  if (typeof value !== 'string') return null;
  const raw = value.trim().toLowerCase();
  if (!raw) return null;
  const host = hostFromValue(raw);
  if (host === null) return null;
  const domain = stripHostDecorations(host);
  return DOMAIN_RE.test(domain) ? domain : null;
}

function parseDomains(query) {
  const tokens = String(query ?? '').split(/[\s,;，；]+/u);
  const domains = [];
  for (const token of tokens) {
    const cleaned = token.replace(/^[^a-z0-9]+|[^a-z0-9]+$/gi, '');
    const domain = normalizeDomain(cleaned);
    if (domain && !domains.includes(domain)) domains.push(domain);
  }
  return domains;
}

function pick(source, keys) {
  if (!isObject(source)) return undefined;
  for (const key of keys) {
    if (source[key] !== undefined && source[key] !== null) return source[key];
  }
  return undefined;
}

function pickString(source, keys) {
  const value = pick(source, keys);
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function flattenContactValues(value, depth = 0) {
  if (depth > 3 || value === undefined || value === null) return [];
  if (Array.isArray(value)) {
    return value.flatMap(item => flattenContactValues(item, depth + 1));
  }
  if (isObject(value)) {
    return Object.values(value).flatMap(item => flattenContactValues(item, depth + 1));
  }
  return [value];
}

function emailFromItem(item) {
  if (typeof item !== 'string') return null;
  const email = item.trim().replace(/^mailto:/i, '').toLowerCase();
  return EMAIL_RE.test(email) ? email : null;
}

function phoneFromItem(item) {
  if (typeof item !== 'string') return null;
  const text = item.replace(/^tel:/i, '').trim();
  return text.replace(/\D/g, '').length >= 7 ? text : null;
}

function hostOfUrl(url) {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

function platformFromHost(host) {
  if (!host) return 'web';
  for (const item of PLATFORMS) {
    if (host === item.host || host.endsWith(`.${item.host}`)) return item.name;
  }
  return host;
}

function socialFromItem(item) {
  if (typeof item !== 'string') return null;
  const url = item.trim();
  if (!/^https?:\/\//i.test(url)) return null;
  return { platform: platformFromHost(hostOfUrl(url)), url };
}

function normalizeEmails(value) {
  const out = [];
  for (const item of flattenContactValues(value)) {
    const email = emailFromItem(item);
    if (email && !out.includes(email)) out.push(email);
  }
  return out;
}

function normalizePhones(value) {
  const out = [];
  for (const item of flattenContactValues(value)) {
    const phone = phoneFromItem(item);
    if (phone && !out.includes(phone)) out.push(phone);
  }
  return out;
}

function normalizeSocials(value) {
  const out = [];
  const seen = new Set();
  for (const item of flattenContactValues(value)) {
    const social = socialFromItem(item);
    if (social && !seen.has(social.url)) {
      seen.add(social.url);
      out.push(social);
    }
  }
  return out;
}

function looksLikeRow(value) {
  return ROW_SIGNAL_KEYS.some(key => value[key] !== undefined && value[key] !== null);
}

function rowsFromPayload(payload, depth = 0) {
  if (Array.isArray(payload)) return payload.filter(isObject);
  if (depth > 4 || !isObject(payload)) return [];
  for (const key of ROW_CONTAINERS) {
    const nested = rowsFromPayload(payload[key], depth + 1);
    if (nested.length > 0) return nested;
  }
  return looksLikeRow(payload) ? [payload] : [];
}

function isTextBlock(block) {
  return isObject(block) && block.type === 'text' && typeof block.text === 'string';
}

function parseTextContent(content) {
  const blocks = Array.isArray(content) ? content.filter(isTextBlock) : [];
  const parsed = [];
  for (const block of blocks) {
    try {
      parsed.push(JSON.parse(block.text));
    } catch {
      // 非 JSON 文本块忽略，最终没有 JSON 时按上游读取失败处理。
    }
  }
  if (parsed.length === 0) throw fail('上游未返回可解析的 JSON 数据');
  return parsed.length === 1 ? parsed[0] : parsed;
}

function parseToolResult(result) {
  const structured = result?.structuredContent;
  if (Array.isArray(structured) && structured.length > 0) return structured;
  if (isObject(structured) && Object.keys(structured).length > 0) return structured;
  return parseTextContent(result?.content);
}

function errorText(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  const text = blocks
    .map(block => (isObject(block) && typeof block.text === 'string' ? block.text : ''))
    .filter(Boolean)
    .join(' ')
    .trim();
  return text || `上游工具返回错误（${result?.isError ?? 'unknown'}）`;
}

function errMessage(error) {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string') return error;
  return '未知错误';
}

function upstreamError(error) {
  const message = errMessage(error);
  const code = AUTH_RE.test(message) ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR';
  return fail(`上游 Website Contact Finder 失败：${message}`, code);
}

function rowDomain(row) {
  for (const key of ROW_DOMAIN_KEYS) {
    const domain = normalizeDomain(row[key]);
    if (domain) return domain;
  }
  return null;
}

function problemText(problem) {
  if (typeof problem === 'string') return problem;
  try {
    return JSON.stringify(problem);
  } catch {
    return '未知错误';
  }
}

function assertRowUsable(row) {
  const problem = pick(row, ['error', 'errorMessage', 'failureReason']);
  if (problem) throw upstreamError(new Error(problemText(problem)));
}

function normalizeWebsite(row, domain) {
  const raw = pickString(row, WEBSITE_KEYS);
  if (!raw) return `https://${domain}`;
  if (/^https?:\/\//i.test(raw)) return raw;
  return `https://${raw.replace(/^\/+/, '')}`;
}

function normalizeCompany(row, domain) {
  const emails = normalizeEmails(pick(row, EMAIL_KEYS));
  const phones = normalizePhones(pick(row, PHONE_KEYS));
  const socials = normalizeSocials(pick(row, SOCIAL_KEYS));
  const name = pickString(row, NAME_KEYS);
  const hasContacts = emails.length + phones.length + socials.length > 0;
  const data = {
    ...row,
    domain,
    website: normalizeWebsite(row, domain),
    emails,
    phones,
    socials,
    hasContacts
  };
  if (name) data.name = name;
  return data;
}

function singleUnscopedRow(rows) {
  return rows.length === 1 ? rows[0] : null;
}

function selectCompany(rows, domain) {
  const matches = rows.filter(row => rowDomain(row) === domain);
  const chosen = matches.length > 0 ? matches[0] : singleUnscopedRow(rows);
  if (!chosen) return null;
  assertRowUsable(chosen);
  return normalizeCompany(chosen, domain);
}

async function callFinder(domain, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(TOOL_NAME, { websites: [domain] });
  } catch (error) {
    throw upstreamError(error);
  }
  if (result?.isError) throw upstreamError(new Error(errorText(result)));
  const rows = rowsFromPayload(parseToolResult(result));
  return selectCompany(rows, domain);
}

function companyRef(domain) {
  return `${REF_PREFIX}company=${encodeURIComponent(domain)}`;
}

function contactRef(domain) {
  return `${REF_PREFIX}contact=${encodeURIComponent(domain)}`;
}

function emailRef(domain, email) {
  return `${REF_PREFIX}email=${encodeURIComponent(domain)}/${encodeURIComponent(email)}`;
}

function invalidRef(message = '未知或无法解析的对象地址') {
  return fail(message, 'OBJECT_INVALID_REF');
}

function parseEmailTarget(raw) {
  const slash = raw.indexOf('/');
  if (slash < 1) throw invalidRef('邮箱地址应为 email=<domain>/<email>');
  const domain = normalizeDomain(safeDecode(raw.slice(0, slash)));
  const email = safeDecode(raw.slice(slash + 1)).trim().toLowerCase();
  if (!domain || !EMAIL_RE.test(email)) throw invalidRef('邮箱地址无效');
  return { type: 'email', domain, email };
}

function parseAddress(address) {
  const match = /^(company|contact|email)=(.+)$/.exec(String(address ?? ''));
  if (!match) throw invalidRef();
  if (match[1] === 'email') return parseEmailTarget(match[2]);
  const domain = normalizeDomain(safeDecode(match[2]));
  if (!domain) throw invalidRef('网站域名地址无效');
  return { type: match[1], domain };
}

function notFound(message) {
  return fail(message, 'OBJECT_NOT_FOUND');
}

function companyObject(company) {
  const result = { type: 'company', data: company };
  if (!company.hasContacts) return result;
  result.links = {
    contact: {
      ref: contactRef(company.domain),
      text: `网站 ${company.domain} 的公开商务联系渠道`
    }
  };
  return result;
}

function toContact(company) {
  const contact = {
    domain: company.domain,
    website: company.website,
    emails: company.emails,
    phones: company.phones,
    socials: company.socials
  };
  if (company.name) contact.name = company.name;
  return contact;
}

function contactObject(company) {
  if (!company.hasContacts) {
    throw notFound(`网站 ${company.domain} 未找到可用的商务联系方式`);
  }
  return {
    type: 'contact',
    data: toContact(company),
    links: {
      company: {
        ref: companyRef(company.domain),
        text: company.name || company.domain
      }
    }
  };
}

function emailObject(target, company) {
  const data = {
    email: target.email,
    domain: target.domain,
    website: company.website
  };
  if (company.name) data.companyName = company.name;
  return {
    type: 'email',
    data,
    links: {
      company: {
        ref: companyRef(target.domain),
        text: company.name || target.domain
      }
    }
  };
}

async function readEmail(target, ctx) {
  const company = await callFinder(target.domain, ctx);
  if (!company) throw notFound(`未找到网站 ${target.domain} 的联系方式记录`);
  if (!company.emails.includes(target.email)) {
    throw notFound(`网站 ${target.domain} 的记录中没有业务邮箱 ${target.email}`);
  }
  return emailObject(target, company);
}

export async function resolve(address, _options, ctx) {
  const target = parseAddress(address);
  if (target.type === 'email') return readEmail(target, ctx);

  const company = await callFinder(target.domain, ctx);
  if (!company) throw notFound(`未找到网站 ${target.domain} 的联系方式记录`);
  if (target.type === 'company') return companyObject(company);
  return contactObject(company);
}

function searchLimit(options) {
  const raw = Number(options?.recallLimit);
  if (!Number.isFinite(raw) || raw < 1) return 5;
  return Math.min(Math.floor(raw), 10);
}

function queryDomains(query, options) {
  const domains = parseDomains(query);
  if (domains.length === 0) {
    throw fail('查询中未找到有效的网站域名或网址；请直接输入公司网站域名', 'SEARCH_QUERY_INVALID');
  }
  return domains.slice(0, searchLimit(options));
}

function makeSearchResult(company) {
  if (!company?.hasContacts) return null;
  const parts = [`网站 ${company.domain}`];
  if (company.name) parts.push(company.name);
  parts.push(
    `邮箱 ${company.emails.length}`,
    `电话 ${company.phones.length}`,
    `社交 ${company.socials.length}`
  );
  if (company.emails.length > 0) {
    parts.push(`业务邮箱 ${company.emails.slice(0, 3).join(', ')}`);
  }
  return {
    ref: companyRef(company.domain),
    text: parts.join(' | ').replace(/\s+/g, ' ')
  };
}

async function safeSearchDomain(domain, ctx) {
  try {
    const company = await callFinder(domain, ctx);
    return { result: makeSearchResult(company), error: null };
  } catch (error) {
    return { result: null, error };
  }
}

async function searchCompanies(query, options, ctx) {
  const domains = queryDomains(query, options);
  if (options?.signal?.aborted) throw fail('搜索已取消', 'SEARCH_ABORTED');

  const settled = await Promise.all(domains.map(domain => safeSearchDomain(domain, ctx)));
  if (options?.signal?.aborted) throw fail('搜索已取消', 'SEARCH_ABORTED');

  const results = settled.map(item => item.result).filter(Boolean);
  const errors = settled.map(item => item.error).filter(Boolean);
  if (results.length === 0 && errors.length > 0) throw errors[0];
  return results;
}

function elapsed(started) {
  return Math.max(1, Date.now() - started);
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'Waypost 网站商务联系方式查找',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['waypostdata.com', 'waypostdata.com, apify.com']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const results = await searchCompanies(query, options, ctx);
        return { ok: true, latencyMs: elapsed(started), results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: elapsed(started),
          error: { kind: 'api', message: errMessage(error) }
        };
      }
    }
  }
};
