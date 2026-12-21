const TOOL = 'quanta1810--website-contact-finder';
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const EMAIL_FIELDS = [
  'emails',
  'emailAddresses',
  'contactEmails',
  'foundEmails',
  'email',
  'emailAddress',
  'contactEmail'
];
const ADDRESS_RE = /^email=([^~\s]+)~([^~\s]+@[^~\s]+)$/;
const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i;

export async function resolve(address, { signal, version } = {}, ctx) {
  const parsed = parseAddress(address);
  const result = await callContactFinder(ctx, parsed.website);
  const rows = extractRows(result);
  const hit = findEmail(rows, parsed.email);
  if (!hit) {
    throw coded('OBJECT_NOT_FOUND', '该网站未返回所请求的公开邮箱');
  }
  const data = normalize(hit, parsed.website);
  return { type: 'email', data };
}

function parseAddress(address) {
  const match = ADDRESS_RE.exec(String(address ?? ''));
  if (!match) {
    throw coded('OBJECT_INVALID_REF', '地址应为 email=<域名>~<邮箱>');
  }
  const website = match[1].toLowerCase();
  const email = match[2].trim();
  if (!DOMAIN_RE.test(website) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw coded('OBJECT_INVALID_REF', '域名或邮箱格式无效');
  }
  return { website, email };
}

async function callContactFinder(ctx, website) {
  let result;
  try {
    result = await ctx.mcp.call(TOOL, { websites: [website] });
  } catch (err) {
    throw classify(err?.message ?? String(err), '上游调用失败');
  }
  if (result?.isError) {
    const message = resultText(result) || '上游工具返回错误';
    throw classify(message, '上游工具返回错误');
  }
  return result;
}

function classify(message, fallback) {
  if (/401|403|unauthorized|forbidden|api token|oauth|authorization/i.test(message)) {
    return coded('OBJECT_AUTH_REQUIRED', '需要有效的 Apify 凭据');
  }
  return coded('UPSTREAM_ERROR', `${fallback}: ${truncate(message, 300)}`);
}

function resultText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .join('\n')
    .trim();
}

function extractRows(result) {
  let payload = result?.structuredContent;
  const text = resultText(result);
  if (payload == null && text) {
    try {
      payload = JSON.parse(text);
    } catch {
      return [];
    }
  }
  return rowsFrom(payload);
}

function rowsFrom(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  for (const key of ['items', 'results', 'records', 'data', 'rows']) {
    const value = payload[key];
    if (Array.isArray(value)) return value;
    if (value && typeof value === 'object') {
      const nested = rowsFrom(value);
      if (nested.length) return nested;
    }
  }
  return looksLikeRow(payload) ? [payload] : [];
}

function looksLikeRow(value) {
  return EMAIL_FIELDS.some((key) => key in value) || 'contacts' in value;
}

function findEmail(rows, target) {
  const needle = target.toLowerCase();
  for (const row of rows) {
    const candidates = [];
    for (const key of EMAIL_FIELDS) {
      addEmails(row?.[key], row, candidates);
    }
    addEmails(row?.contacts, row, candidates);
    const hit = candidates.find((item) => item.address.toLowerCase() === needle);
    if (hit) return hit;
  }
  return null;
}

function addEmails(value, context, out) {
  if (typeof value === 'string') {
    for (const address of value.match(EMAIL_RE) ?? []) {
      out.push({ address, context });
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) addEmails(item, context, out);
    return;
  }
  if (!value || typeof value !== 'object') return;
  const merged = { ...context, ...value };
  const direct = value.email ?? value.address ?? value.value ?? value.emailAddress;
  if (typeof direct === 'string') {
    addEmails(direct, merged, out);
    return;
  }
  for (const key of EMAIL_FIELDS) addEmails(value[key], merged, out);
}

function normalize(hit, website) {
  const context = hit.context ?? {};
  const data = {
    email: hit.address.toLowerCase(),
    website
  };
  const page = firstString(
    context.page,
    context.sourcePage,
    context.foundOn,
    context.foundOnPage,
    context.pageUrl,
    context.url
  );
  if (page) data.page = page;
  const contactPage = firstString(
    context.contactPage,
    context.contact_page,
    context.contactUrl,
    context.contactURL
  );
  if (contactPage) data.contactPage = contactPage;
  const socialLinks = toUrlList(
    context.socialLinks ?? context.socialProfiles ?? context.socials ?? context.social ?? []
  );
  if (socialLinks.length) data.socialLinks = socialLinks;
  return data;
}

function firstString(...values) {
  return values.find((value) => typeof value === 'string' && value.trim())?.trim() ?? null;
}

function toUrlList(value) {
  const items = Array.isArray(value) ? value : [value];
  const urls = [];
  for (const item of items) {
    const url = typeof item === 'string' ? item : item?.url ?? item?.href ?? item?.link;
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) urls.push(url);
  }
  return [...new Set(urls)];
}

function truncate(value, limit) {
  const text = String(value ?? '');
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

function coded(code, message) {
  return Object.assign(new Error(message), { code });
}
