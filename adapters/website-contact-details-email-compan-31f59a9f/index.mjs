const TOOL = 'extract_website_contacts_and_dossier';
const DOMAIN_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
const EMAIL_KEYS = ['emails', 'emailAddresses', 'email_addresses', 'contactEmails', 'contact_emails'];
const PHONE_KEYS = ['phones', 'phoneNumbers', 'phone_numbers', 'contactPhones', 'contact_phones'];
const DOSSIER_KEYS = [...EMAIL_KEYS, ...PHONE_KEYS, 'socials', 'socialProfiles', 'social_profiles', 'mailSetup', 'techStack'];

function fail(message, code) {
  throw Object.assign(new Error(message), { code });
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parsePossiblyJson(value) {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function normalizeDomain(input) {
  const domain = String(input ?? '').trim().toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
    .replace(/^www\./, '')
    .replace(/[/?#].*$/, '')
    .replace(/\.$/, '');
  if (!DOMAIN_RE.test(domain)) fail('无效的域名地址', 'OBJECT_INVALID_REF');
  return domain;
}

function looseDomain(input) {
  return String(input ?? '').trim().toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
    .replace(/^www\./, '')
    .replace(/[/?#].*$/, '')
    .replace(/\.$/, '');
}

function resultText(result) {
  return (result?.content ?? [])
    .filter((part) => part?.type === 'text')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function raiseToolError(result) {
  const message = resultText(result) || '上游工具返回错误';
  if (/401|403|unauthor|forbidden|bearer|apify token|api token|credential/i.test(message)) {
    fail(`上游需要有效的 Apify 凭据：${message}`, 'OBJECT_AUTH_REQUIRED');
  }
  fail(`上游读取失败：${message}`, 'UPSTREAM_ERROR');
}

function parsePayload(result) {
  if (result?.structuredContent !== undefined && result?.structuredContent !== null) {
    return parsePossiblyJson(result.structuredContent);
  }
  const text = resultText(result);
  if (!text) fail('上游未返回可解析内容', 'OBJECT_PARSE_ERROR');
  return parsePossiblyJson(text);
}

function unwrapRecord(payload) {
  let value = parsePossiblyJson(payload);
  if (Array.isArray(value)) value = value[0];
  else if (isObject(value) && Array.isArray(value.items)) value = value.items[0];
  else if (isObject(value) && Array.isArray(value.results)) value = value.results[0];
  if (isObject(value) && !DOSSIER_KEYS.some((key) => value[key] != null) && value.data != null) {
    value = parsePossiblyJson(value.data);
  }
  if (Array.isArray(value)) value = value[0];
  return isObject(value) ? value : null;
}

function extractList(record, keys) {
  for (const key of keys) {
    const value = record[key];
    if (Array.isArray(value)) return value;
    if (typeof value === 'string' && value.trim()) return [value];
  }
  return [];
}

function emailAddress(entry) {
  if (typeof entry === 'string') return entry;
  if (!isObject(entry)) return null;
  return entry.email ?? entry.address ?? entry.value ?? null;
}

function phoneNumber(entry) {
  if (typeof entry === 'string') return entry;
  if (!isObject(entry)) return null;
  return entry.phone ?? entry.number ?? entry.value ?? null;
}

function toEmailRecord(entry, index, domain) {
  if (typeof entry === 'string') return { domain, index, address: entry };
  const address = emailAddress(entry);
  return { ...(isObject(entry) ? entry : { value: entry }), domain, index, ...(address ? { address } : {}) };
}

function toContactRecord(entry, index, domain) {
  if (typeof entry === 'string') return { domain, index, phone: entry };
  const phone = phoneNumber(entry);
  return { ...(isObject(entry) ? entry : { value: entry }), domain, index, ...(phone ? { phone } : {}) };
}

function buildLinks(domain, emails, phones) {
  const links = {};
  emails.forEach((entry, index) => {
    links[`email_${index + 1}`] = {
      ref: `email=${domain}/${index}`,
      text: emailAddress(entry) || `${domain} 邮箱 #${index + 1}`
    };
  });
  phones.forEach((entry, index) => {
    links[`phone_${index + 1}`] = {
      ref: `contact=${domain}/phone/${index}`,
      text: phoneNumber(entry) || `${domain} 电话 #${index + 1}`
    };
  });
  return links;
}

function domainMatches(record, domain) {
  const raw = record.domain ?? record.website ?? record.url;
  if (raw == null || String(raw).trim() === '') return true;
  return looseDomain(raw) === domain;
}

async function readDossier(domain, ctx) {
  const result = await ctx.mcp.call(TOOL, { domains: [domain] });
  if (result?.isError) raiseToolError(result);
  const record = unwrapRecord(parsePayload(result));
  if (!record || !domainMatches(record, domain)) {
    fail(`上游未返回 ${domain} 的联系人档案`, 'OBJECT_NOT_FOUND');
  }
  return record;
}

async function resolveCompany(domainInput, ctx) {
  const domain = normalizeDomain(domainInput);
  const record = await readDossier(domain, ctx);
  const emails = extractList(record, EMAIL_KEYS);
  const phones = extractList(record, PHONE_KEYS);
  return {
    type: 'company',
    data: { ...record, domain },
    links: buildLinks(domain, emails, phones)
  };
}

async function resolveEmail(domainInput, indexText, ctx) {
  const domain = normalizeDomain(domainInput);
  const record = await readDossier(domain, ctx);
  const emails = extractList(record, EMAIL_KEYS);
  const index = Number(indexText);
  if (!Number.isSafeInteger(index) || index < 0 || index >= emails.length) {
    fail(`${domain} 的邮箱 #${indexText} 不存在`, 'OBJECT_NOT_FOUND');
  }
  return {
    type: 'email',
    data: toEmailRecord(emails[index], index, domain),
    links: { company: { ref: `company=${domain}`, text: domain } }
  };
}

async function resolveContact(domainInput, indexText, ctx) {
  const domain = normalizeDomain(domainInput);
  const record = await readDossier(domain, ctx);
  const phones = extractList(record, PHONE_KEYS);
  const index = Number(indexText);
  if (!Number.isSafeInteger(index) || index < 0 || index >= phones.length) {
    fail(`${domain} 的电话 #${indexText} 不存在`, 'OBJECT_NOT_FOUND');
  }
  return {
    type: 'contact',
    data: toContactRecord(phones[index], index, domain),
    links: { company: { ref: `company=${domain}`, text: domain } }
  };
}

export async function resolve(address, { signal, version }, ctx) {
  const raw = String(address ?? '');
  let match = /^company=([^/]+)$/.exec(raw);
  if (match) return resolveCompany(match[1], ctx);
  match = /^email=([^/]+)\/(\d+)$/.exec(raw);
  if (match) return resolveEmail(match[1], match[2], ctx);
  match = /^contact=([^/]+)\/phone\/(\d+)$/.exec(raw);
  if (match) return resolveContact(match[1], match[2], ctx);
  fail('未知地址；支持 company=<域名>、email=<域名>/<下标>、contact=<域名>/phone/<下标>', 'OBJECT_INVALID_REF');
}
