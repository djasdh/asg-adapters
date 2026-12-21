const ADAPTER = 'website-rag-markdown-crawler-contact-7b5d4374';
const TOOL = 'find_company_emails_phones_tech';

const DOMAIN_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const EMAIL_RE = /^[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;
const EMAIL_KEY_RE = /mail/i;
const TECH_KEY_RE = /tech|stack/i;
const TECH_CONTROL_RE = /^(detected|count|total|categories|technologies|tech|techstack|stack|items|results|list)$/i;
const AUTH_RE = /configuration_required|api[_\s-]?token|bearer|unauthori[sz]ed|forbidden|\b40[13]\b/i;
const TECH_NAME_KEYS = ['name', 'title', 'technology', 'tech', 'value', 'slug'];

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function isObject(value) {
  return value !== null && typeof value === 'object';
}

function isPlainObject(value) {
  return isObject(value) && !Array.isArray(value);
}

function contactRef(domain) {
  return `${ADAPTER}@contact=${domain}`;
}

function emailRef(domain, email) {
  return `${ADAPTER}@email=${domain}/${encodeURIComponent(email)}`;
}

function modelRef(domain, name) {
  return `${ADAPTER}@model=${domain}/${encodeURIComponent(name)}`;
}

function normalizeDomain(raw) {
  let value = String(raw).trim();
  if (/^https?:\/\//i.test(value)) {
    try {
      value = new URL(value).hostname;
    } catch {
      throw fail('OBJECT_INVALID_REF', '无效的域名');
    }
  } else {
    value = value.split('/')[0];
    const at = value.lastIndexOf('@');
    if (at >= 0) value = value.slice(at + 1);
    const colon = value.indexOf(':');
    if (colon >= 0) value = value.slice(0, colon);
  }
  value = value.toLowerCase().replace(/\.$/, '');
  if (!DOMAIN_RE.test(value)) throw fail('OBJECT_INVALID_REF', '无效的域名');
  return value;
}

function extractText(result) {
  if (!Array.isArray(result?.content)) return '';
  const part = result.content.find(item => item?.type === 'text' && typeof item.text === 'string');
  return part?.text ?? '';
}

function toolError(result) {
  const text = extractText(result).slice(0, 500);
  if (AUTH_RE.test(text)) return fail('OBJECT_AUTH_REQUIRED', '上游 Apify 需要有效的 APIFY_API_TOKEN');
  const suffix = text ? `: ${text.replace(/\s+/g, ' ')}` : '';
  return fail('OBJECT_UPSTREAM', `上游调用失败${suffix}`);
}

function mapCallError(error) {
  const message = String(error?.message ?? error ?? '').slice(0, 300);
  if (AUTH_RE.test(message)) return fail('OBJECT_AUTH_REQUIRED', '上游 Apify 需要有效的 APIFY_API_TOKEN');
  return fail('OBJECT_UPSTREAM', `上游调用失败${message ? `: ${message}` : ''}`);
}

function parseJsonText(text) {
  if (!text) throw fail('OBJECT_NOT_FOUND', '上游未返回数据');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('OBJECT_NOT_FOUND', '上游未返回可解析的数据');
  }
}

function parsePayload(result) {
  let payload = result.structuredContent;
  if (payload == null) payload = parseJsonText(extractText(result));
  if (typeof payload === 'string') payload = parseJsonText(payload);
  if (payload == null) throw fail('OBJECT_NOT_FOUND', '上游未返回数据');
  return payload;
}

function pickReport(payload) {
  let value = payload;
  if (isPlainObject(value)) {
    if (Array.isArray(value.items)) value = value.items;
    else if (Array.isArray(value.datasetItems)) value = value.datasetItems;
  }
  if (Array.isArray(value)) value = value[0];
  if (!isPlainObject(value)) throw fail('OBJECT_NOT_FOUND', '上游未返回联系人线索');
  return value;
}

async function fetchReport(domain, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(TOOL, {
      websites: [domain],
      maxPagesPerDomain: 5,
      verifyMxRecords: true,
      detectTechStack: true
    });
  } catch (error) {
    throw mapCallError(error);
  }
  if (!result || result.isError) throw toolError(result);
  return pickReport(parsePayload(result));
}

function collectKeyed(root, keyRe) {
  const out = [];
  const stack = [root];
  while (stack.length) {
    const value = stack.pop();
    if (!isObject(value)) continue;
    if (Array.isArray(value)) {
      for (const item of value) stack.push(item);
      continue;
    }
    for (const [key, val] of Object.entries(value)) {
      if (keyRe.test(key)) out.push(val);
      stack.push(val);
    }
  }
  return out;
}

function addMatches(text, set) {
  const matches = text.match(/[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi) ?? [];
  for (const match of matches) set.add(match.toLowerCase());
}

function pushObjectEntries(obj, stack, set) {
  for (const [key, value] of Object.entries(obj)) {
    if (EMAIL_KEY_RE.test(key)) addMatches(key, set);
    stack.push(value);
  }
}

function extractEmails(report) {
  const set = new Set();
  const stack = [...collectKeyed(report, EMAIL_KEY_RE)];
  while (stack.length) {
    const value = stack.pop();
    if (typeof value === 'string') {
      addMatches(value, set);
      continue;
    }
    if (Array.isArray(value)) {
      stack.push(...value);
      continue;
    }
    if (isObject(value)) pushObjectEntries(value, stack, set);
  }
  return [...set].sort();
}

function addTech(map, name, raw) {
  if (typeof name !== 'string') return;
  const clean = name.trim();
  if (!clean) return;
  if (clean.length > 100) return;
  if (/^(true|false|null|undefined)$/i.test(clean)) return;
  const key = clean.toLowerCase();
  if (map.has(key)) return;
  map.set(key, { name: clean, raw });
}

function addTechString(text, map) {
  const parts = text.split(/[,;\n]+/);
  for (const part of parts) addTech(map, part, text);
}

function addObjectTech(key, value, map) {
  if (value === null) return;
  if (typeof value === 'number') return;
  if (typeof value === 'function') return;
  addTech(map, key, value);
}

function absorbTechObject(obj, map, stack) {
  for (const key of TECH_NAME_KEYS) {
    const value = obj[key];
    if (typeof value === 'string') {
      addTech(map, value, obj);
      return;
    }
  }
  for (const [key, value] of Object.entries(obj)) {
    if (TECH_CONTROL_RE.test(key)) {
      stack.push(value);
      continue;
    }
    addObjectTech(key, value, map);
  }
}

function extractTechnologies(report) {
  const map = new Map();
  const stack = [...collectKeyed(report, TECH_KEY_RE)];
  while (stack.length) {
    const value = stack.pop();
    if (typeof value === 'string') {
      addTechString(value, map);
      continue;
    }
    if (Array.isArray(value)) {
      stack.push(...value);
      continue;
    }
    if (isObject(value)) absorbTechObject(value, map, stack);
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function parseEmailAddress(address) {
  const match = /^email=([^/]+)\/(.+)$/.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '无效的邮箱地址');
  const domain = normalizeDomain(match[1]);
  let email = match[2];
  try {
    email = decodeURIComponent(email);
  } catch {
    throw fail('OBJECT_INVALID_REF', '无效的邮箱地址');
  }
  email = email.trim().toLowerCase();
  if (!EMAIL_RE.test(email)) throw fail('OBJECT_INVALID_REF', '无效的邮箱地址');
  return { domain, email };
}

function parseModelAddress(address) {
  const match = /^model=([^/]+)\/(.+)$/.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '无效的技术栈地址');
  const domain = normalizeDomain(match[1]);
  let name = match[2];
  try {
    name = decodeURIComponent(name);
  } catch {
    throw fail('OBJECT_INVALID_REF', '无效的技术栈地址');
  }
  name = name.trim();
  if (!name) throw fail('OBJECT_INVALID_REF', '无效的技术栈地址');
  if (name.length > 100) throw fail('OBJECT_INVALID_REF', '无效的技术栈地址');
  return { domain, name };
}

async function resolveContact(encoded, ctx) {
  const domain = normalizeDomain(encoded);
  const report = await fetchReport(domain, ctx);
  const emails = extractEmails(report);
  const technologies = extractTechnologies(report);
  const links = {};
  if (emails.length > 0) {
    links.primaryEmail = { ref: emailRef(domain, emails[0]), text: emails[0] };
  }
  if (technologies.length > 0) {
    links.primaryTechnology = { ref: modelRef(domain, technologies[0].name), text: technologies[0].name };
  }
  return {
    type: 'contact',
    data: {
      domain,
      emails: emails.map(email => ({ email, ref: emailRef(domain, email) })),
      technologies: technologies.map(item => ({ name: item.name, ref: modelRef(domain, item.name) })),
      report
    },
    links
  };
}

async function resolveEmail(address, ctx) {
  const { domain, email } = parseEmailAddress(address);
  const report = await fetchReport(domain, ctx);
  if (!extractEmails(report).includes(email)) {
    throw fail('OBJECT_NOT_FOUND', '未在该域名的联系人线索中找到此邮箱');
  }
  return {
    type: 'email',
    data: { domain, email },
    links: { contact: { ref: contactRef(domain), text: domain } }
  };
}

async function resolveModel(address, ctx) {
  const { domain, name } = parseModelAddress(address);
  const report = await fetchReport(domain, ctx);
  const target = name.toLowerCase();
  const found = extractTechnologies(report).find(item => item.name.toLowerCase() === target);
  if (!found) throw fail('OBJECT_NOT_FOUND', '未在该域名的联系人线索中找到此技术栈条目');
  return {
    type: 'model',
    data: { domain, name: found.name, evidence: found.raw },
    links: { contact: { ref: contactRef(domain), text: domain } }
  };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw fail('OBJECT_INVALID_REF', '未知地址');
  if (address.startsWith('contact=')) return resolveContact(address.slice('contact='.length), ctx);
  if (address.startsWith('email=')) return resolveEmail(address, ctx);
  if (address.startsWith('model=')) return resolveModel(address, ctx);
  throw fail('OBJECT_INVALID_REF', '未知地址');
}
