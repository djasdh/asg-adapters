const ADAPTER_ID = 'b2b-website-lead-contact-tech-stack-e75289e2';
const TOOL = 'enrich_company_domain';
const DOMAIN_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
const EMAIL_RE = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,15}$/i;
const META_KEYS = ['role', 'category', 'label', 'title', 'name', 'source', 'sourcePage', 'confidence', 'primary'];

function readError(message, code) {
  return Object.assign(new Error(message), { code });
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeDomain(raw) {
  let value = String(raw || '').trim().toLowerCase();
  value = value.replace(/^https?:\/\//, '').split(/[/?#]/)[0];
  value = value.replace(/^www\./, '').replace(/:\d+$/, '').replace(/\.$/, '');
  if (!value || value.length > 253 || value.includes('..')) return null;
  return DOMAIN_RE.test(value) ? value : null;
}

function normalizeEmail(raw) {
  if (typeof raw !== 'string') return null;
  const email = raw.trim().replace(/^mailto:/i, '').toLowerCase();
  return EMAIL_RE.test(email) ? email : null;
}

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

function parseEmailRef(value) {
  const cut = value.indexOf('/');
  if (cut <= 0 || cut === value.length - 1) return null;
  const domain = normalizeDomain(value.slice(0, cut));
  if (!domain) return null;
  const decoded = safeDecode(value.slice(cut + 1));
  if (decoded === null) return null;
  const selector = decoded.trim().toLowerCase();
  if (selector === 'primary') return { domain, selector };
  const email = normalizeEmail(selector);
  if (!email) return null;
  return { domain, selector: email };
}

function parseAddress(address) {
  const match = /^(company|email)=(.+)$/.exec(String(address || '').trim());
  if (!match) throw readError('未知地址，应为 company=<domain> 或 email=<domain>/<primary|email>', 'OBJECT_INVALID_REF');
  if (match[1] === 'company') {
    const domain = normalizeDomain(match[2]);
    if (!domain) throw readError('无效的公司域名', 'OBJECT_INVALID_REF');
    return { type: 'company', domain };
  }
  const parsed = parseEmailRef(match[2]);
  if (!parsed) throw readError('无效的邮箱地址，应为 <domain>/primary 或 <domain>/<email>', 'OBJECT_INVALID_REF');
  return { type: 'email', ...parsed };
}

function companyRef(domain) {
  return `${ADAPTER_ID}@company=${domain}`;
}

function emailRef(domain, selector) {
  return `${ADAPTER_ID}@email=${domain}/${encodeURIComponent(selector)}`;
}

function extractText(res) {
  if (Array.isArray(res?.content)) {
    return res.content.map((item) => (typeof item?.text === 'string' ? item.text : '')).join('\n');
  }
  if (res?.structuredContent) return JSON.stringify(res.structuredContent);
  return String(res?.error || '');
}

function upstreamError(res) {
  const text = extractText(res);
  const lower = text.toLowerCase();
  let code = 'OBJECT_READ_FAILED';
  if (/401|403|unauthor|forbidden/.test(lower)) code = 'OBJECT_AUTH_REQUIRED';
  else if (/404|not found/.test(lower)) code = 'OBJECT_NOT_FOUND';
  return readError('上游读取失败: ' + (text.slice(0, 200) || '未知错误'), code);
}

function parseContent(res) {
  const content = Array.isArray(res?.content) ? res.content : [];
  for (const item of content) {
    if (typeof item?.text !== 'string') continue;
    try {
      const parsed = JSON.parse(item.text);
      if (isRecord(parsed)) return parsed;
    } catch {
      continue;
    }
  }
  return null;
}

function readPayload(res) {
  if (isRecord(res?.structuredContent) && Object.keys(res.structuredContent).length > 0) {
    return res.structuredContent;
  }
  return parseContent(res);
}

function unwrapPayload(payload) {
  if (isRecord(payload?.result) && !payload.domain && !payload.companyName) return payload.result;
  return payload;
}

function assertPayload(payload) {
  if (!isRecord(payload)) throw readError('上游返回空结果或非对象 JSON', 'OBJECT_READ_FAILED');
  if (payload.ok === false) throw readError('上游富集失败: ' + String(payload.error || '未知错误'), 'OBJECT_READ_FAILED');
  if (!payload.domain && !payload.companyName) throw readError('上游返回缺少公司信息', 'OBJECT_READ_FAILED');
  return payload;
}

async function callEnrich(domain, ctx, signal) {
  let res;
  try {
    res = await ctx.mcp.call(TOOL, { domain }, { signal });
  } catch (err) {
    throw readError('上游调用失败: ' + String(err?.message || err), 'OBJECT_READ_FAILED');
  }
  if (res?.isError) throw upstreamError(res);
  return assertPayload(unwrapPayload(readPayload(res)));
}

function pickMeta(item) {
  const meta = {};
  for (const key of META_KEYS) {
    if (item[key] != null) meta[key] = item[key];
  }
  return meta;
}

function addEmail(email, meta, map) {
  if (!email) return;
  const existing = map.get(email);
  if (existing) Object.assign(existing, meta || {});
  else map.set(email, { email, ...(meta || {}) });
}

function addEmailItem(item, map) {
  if (typeof item === 'string') {
    addEmail(normalizeEmail(item), null, map);
    return;
  }
  if (!isRecord(item)) return;
  const email = normalizeEmail(item.email ?? item.address ?? item.value);
  if (email) addEmail(email, pickMeta(item), map);
}

function ingest(value, map) {
  if (Array.isArray(value)) {
    value.forEach((item) => addEmailItem(item, map));
    return;
  }
  if (isRecord(value)) {
    Object.values(value).forEach((item) => {
      if (Array.isArray(item)) item.forEach((entry) => addEmailItem(entry, map));
      else addEmailItem(item, map);
    });
    return;
  }
  addEmailItem(value, map);
}

function primaryRaw(payload) {
  const summary = payload?.contactSummary || {};
  return summary.primaryOutboundEmail || summary.primaryEmail || payload?.primaryOutboundEmail || payload?.primaryEmail || null;
}

function getPrimary(payload) {
  return normalizeEmail(primaryRaw(payload));
}

function markPrimary(payload, map) {
  const email = getPrimary(payload);
  if (!email) return;
  const existing = map.get(email);
  if (existing) existing.primary = true;
  else map.set(email, { email, primary: true, role: 'primary_outbound' });
}

function extractEmails(payload) {
  const map = new Map();
  for (const [key, value] of Object.entries(payload)) {
    const looksLikeContacts = /email|contact/i.test(key);
    const isAggregate = /infrastructure|summary|provider|count/i.test(key);
    if (looksLikeContacts && !isAggregate) ingest(value, map);
  }
  ingest(payload.contactSummary?.emails, map);
  ingest(payload.contactSummary?.contacts, map);
  markPrimary(payload, map);
  return [...map.values()];
}

function selectEmail(entries, selector) {
  if (selector === 'primary') return entries.find((entry) => entry.primary === true) || null;
  return entries.find((entry) => entry.email === selector) || null;
}

async function resolveCompany(parsed, ctx, signal) {
  const payload = await callEnrich(parsed.domain, ctx, signal);
  const data = { ...payload, domain: parsed.domain, companyName: String(payload.companyName || parsed.domain) };
  const primary = getPrimary(payload);
  const links = primary ? { primaryEmail: { ref: emailRef(parsed.domain, 'primary'), text: primary } } : {};
  return { type: 'company', data, links };
}

async function resolveEmail(parsed, ctx, signal) {
  const payload = await callEnrich(parsed.domain, ctx, signal);
  const entry = selectEmail(extractEmails(payload), parsed.selector);
  if (!entry) throw readError('上游结果中不存在指定邮箱: ' + parsed.selector, 'OBJECT_NOT_FOUND');
  const data = { ...entry, companyDomain: parsed.domain };
  const links = {
    company: {
      ref: companyRef(parsed.domain),
      text: String(payload.companyName || parsed.domain)
    }
  };
  return { type: 'email', data, links };
}

export async function resolve(address, { signal } = {}, ctx) {
  const parsed = parseAddress(address);
  if (parsed.type === 'company') return resolveCompany(parsed, ctx, signal);
  return resolveEmail(parsed, ctx, signal);
}
