const ADAPTER_ID = 'website-contact-finder-tech-stack-em-23a8aa18';

const DOMAIN_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
const EMAIL_RE = /^[a-z0-9.!#$%&'*+=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const COMPANY_ADDR_RE = /^company=([^/?#\s]+)$/;
const CONTACT_ADDR_RE = /^contact=([^/?#\s]+)\/([^/?#\s]+@[^/?#\s]+)$/;
const EMAIL_ADDR_RE = /^email=([^/?#\s]+@[^/?#\s]+)$/;

function raise(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function failUpstream(message) {
  const text = String(message || '未知错误').replace(/\s+/g, ' ').trim().slice(0, 300);
  const auth = /auth|unauthori[sz]ed|forbidden|token|401|403/i.test(text);
  const code = auth ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR';
  const prefix = auth ? '上游鉴权失败或缺少凭据：' : '上游读取失败：';
  raise(code, prefix + text);
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeDomain(value) {
  const domain = String(value).trim().toLowerCase().replace(/^www\./, '');
  if (!DOMAIN_RE.test(domain)) raise('OBJECT_INVALID_REF', '无效的域名地址');
  return domain;
}

function normalizeEmail(value) {
  const email = String(value).trim().toLowerCase();
  if (!EMAIL_RE.test(email)) raise('OBJECT_INVALID_REF', '无效的邮箱地址');
  return email;
}

function normalizeLooseDomain(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  return value.trim().toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .split(/[/?#]/)[0]
    .replace(/:\d+$/, '');
}

function parseCompanyAddress(address) {
  const match = COMPANY_ADDR_RE.exec(address);
  if (!match) raise('OBJECT_INVALID_REF', '公司地址应为 company=<domain>');
  return normalizeDomain(match[1]);
}

function parseContactAddress(address) {
  const match = CONTACT_ADDR_RE.exec(address);
  if (!match) raise('OBJECT_INVALID_REF', '联系人地址应为 contact=<domain>/<email>');
  return {
    domain: normalizeDomain(match[1]),
    email: normalizeEmail(match[2])
  };
}

function parseEmailAddress(address) {
  const match = EMAIL_ADDR_RE.exec(address);
  if (!match) raise('OBJECT_INVALID_REF', '邮箱地址应为 email=<email>');
  return normalizeEmail(match[1]);
}

function textOf(result) {
  const blocks = Array.isArray(result && result.content) ? result.content : [];
  return blocks
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n');
}

function parseJsonPayload(text) {
  const candidates = [];
  if (typeof text === 'string' && text.trim()) candidates.push(text.trim());
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text || '');
  if (fenced) candidates.push(fenced[1].trim());
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      // 继续尝试下一种文本形态
    }
  }
  return null;
}

function payloadOf(result) {
  const structured = result ? result.structuredContent : undefined;
  if (structured !== undefined && structured !== null) return structured;
  const parsed = parseJsonPayload(textOf(result));
  if (parsed === null) failUpstream('响应不是可解析的 JSON');
  return parsed;
}

function recordsOf(payload) {
  if (Array.isArray(payload)) return payload;
  if (isRecord(payload)) {
    for (const key of ['items', 'results', 'records', 'data']) {
      if (Array.isArray(payload[key])) return payload[key];
    }
    return [payload];
  }
  failUpstream('响应结构不符合预期');
}

async function callTool(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    failUpstream(error && error.message ? error.message : String(error));
  }
  if (result && result.isError) failUpstream(textOf(result) || '上游工具返回错误');
  if (!result) failUpstream('上游未返回内容');
  return recordsOf(payloadOf(result));
}

function assertUsableRecord(record) {
  if (!isRecord(record)) failUpstream('返回记录不是对象');
  if (typeof record.error === 'string' && record.error) failUpstream(record.error);
  return record;
}

function pickCompany(records, domain) {
  const objects = records.filter(isRecord);
  if (objects.length === 1) return objects[0];
  return objects.find((item) =>
    normalizeLooseDomain(item.domain) === domain ||
    normalizeLooseDomain(item.inputTarget) === domain
  ) || null;
}

async function analyzeWebsite(ctx, domain) {
  const records = await callTool(ctx, 'analyze_websites_contacts_and_techstack', {
    websites: [`https://${domain}`]
  });
  const record = pickCompany(records, domain);
  if (!record) raise('OBJECT_NOT_FOUND', '未找到该网站的分析记录');
  return assertUsableRecord(record);
}

function collectEmails(company) {
  const direct = Array.isArray(company.emails) ? company.emails : [];
  const verified = Array.isArray(company.verifiedEmails) ? company.verifiedEmails : [];
  const verifiedEmails = verified
    .map((item) => item && item.email)
    .filter((item) => typeof item === 'string');
  return new Set([...direct, ...verifiedEmails].map((item) => String(item).toLowerCase()));
}

function pickVerification(company, email) {
  const verified = Array.isArray(company.verifiedEmails) ? company.verifiedEmails : [];
  return verified.find((item) =>
    isRecord(item) && typeof item.email === 'string' && item.email.toLowerCase() === email
  ) || null;
}

function buildContact(company, domain, email) {
  return {
    domain,
    companyTitle: company.companyTitle ?? null,
    email,
    verification: pickVerification(company, email),
    phones: Array.isArray(company.phones) ? company.phones : [],
    vatNumber: company.vatNumber ?? null,
    linkedinUrl: company.linkedinUrl ?? null,
    instagramUrl: company.instagramUrl ?? null,
    sourceUrl: company.finalUrl ?? null
  };
}

async function resolveCompany(address, ctx) {
  const domain = parseCompanyAddress(address);
  const data = await analyzeWebsite(ctx, domain);
  return { type: 'company', data };
}

async function resolveContact(address, ctx) {
  const parsed = parseContactAddress(address);
  const company = await analyzeWebsite(ctx, parsed.domain);
  if (!collectEmails(company).has(parsed.email)) {
    raise('OBJECT_NOT_FOUND', '该网站的分析结果中未发现此邮箱');
  }
  const data = buildContact(company, parsed.domain, parsed.email);
  const link = {
    ref: `${ADAPTER_ID}@company=${parsed.domain}`,
    text: company.companyTitle || parsed.domain
  };
  if (company.scrapedAtUnix !== undefined && company.scrapedAtUnix !== null) {
    link.version = String(company.scrapedAtUnix);
  }
  return { type: 'contact', data, links: { company: link } };
}

function findEmailRecord(records, email) {
  const objects = records.filter(isRecord).map((item) => assertUsableRecord(item));
  const found = objects.find((item) =>
    typeof item.email === 'string' && item.email.toLowerCase() === email
  );
  if (!found) raise('OBJECT_NOT_FOUND', '上游未返回该邮箱的校验记录');
  return found;
}

async function resolveEmail(address, ctx) {
  const email = parseEmailAddress(address);
  const records = await callTool(ctx, 'verify_emails_and_domain_dns', {
    emails: [email]
  });
  const data = findEmailRecord(records, email);
  return { type: 'email', data };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') raise('OBJECT_INVALID_REF', '地址必须是字符串');
  if (address.startsWith('company=')) return resolveCompany(address, ctx);
  if (address.startsWith('contact=')) return resolveContact(address, ctx);
  if (address.startsWith('email=')) return resolveEmail(address, ctx);
  raise('OBJECT_INVALID_REF', '未知地址类型');
}
