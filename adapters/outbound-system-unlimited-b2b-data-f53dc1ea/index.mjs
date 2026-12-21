const ADAPTER = 'outbound-system-unlimited-b2b-data-f53dc1ea';
const ENGINE_ID = 'gateway.search:outbound-system-unlimited-b2b-data-f53dc1ea';
const LIST_KEYS = ['people', 'results', 'contacts', 'leads', 'data', 'items'];
const WRAP_KEYS = ['person', 'profile', 'result', 'data'];
const LINKEDIN_KEYS = ['linkedin_url', 'linkedinUrl', 'linkedin', 'person_linkedin_url', 'linkedin_profile', 'profile_linkedin_url'];
const EMAIL_KEYS = ['email', 'work_email', 'verified_email', 'business_email', 'primary_email', 'email_address', 'emails', 'email_addresses'];
const STRING_KEYS = new Set(['title', 'seniority', 'department', 'country', 'state', 'city', 'zip', 'industry', 'email_provider']);
const INT_KEYS = new Set(['min_employees', 'max_employees', 'limit', 'offset']);
const BOOL_KEYS = new Set(['verified', 'has_email', 'has_cell']);
const FILTER_ORDER = ['title', 'seniority', 'department', 'country', 'state', 'city', 'zip', 'industry', 'email_provider', 'min_employees', 'max_employees', 'verified', 'has_email', 'has_cell', 'limit', 'offset'];

const isObj = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const invalidRef = (message) => Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
const notFound = (message) => Object.assign(new Error(message), { code: 'OBJECT_NOT_FOUND' });
const contactRefFor = (kind, id) => `${ADAPTER}@contact=${kind}=${encodeURIComponent(id)}`;
const emailRefFor = (id) => `${ADAPTER}@email=${encodeURIComponent(id)}`;

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function decodePart(value, decode) {
  if (!decode) return value;
  try {
    return decodeURIComponent(value);
  } catch {
    throw invalidRef('地址编码无效');
  }
}

function parseBool(value) {
  const text = String(value).trim().toLowerCase();
  if (['true', '1', 'yes'].includes(text)) return true;
  if (['false', '0', 'no'].includes(text)) return false;
  throw invalidRef('布尔值应为 true 或 false');
}

function assignFilter(out, key, value) {
  if (STRING_KEYS.has(key)) {
    out[key] = value;
    return;
  }
  if (INT_KEYS.has(key)) {
    const number = Number(value);
    if (!Number.isInteger(number) || number < 0) throw invalidRef(`${key} 应为非负整数`);
    out[key] = number;
    return;
  }
  if (BOOL_KEYS.has(key)) {
    out[key] = parseBool(value);
    return;
  }
  throw invalidRef(`不支持的筛选字段: ${key}`);
}

function parseKeyValues(text, decode) {
  const out = {};
  if (!text) return out;
  for (const part of text.split(';')) {
    if (!part.trim()) continue;
    const at = part.indexOf('=');
    if (at <= 0) throw invalidRef('筛选条件应使用 key=value 形式');
    const key = decodePart(part.slice(0, at).trim(), decode);
    const value = decodePart(part.slice(at + 1).trim(), decode);
    assignFilter(out, key, value);
  }
  return out;
}

function parseDatabase(rest) {
  if (rest === 'people') return {};
  if (!rest.startsWith('people;')) throw invalidRef('数据库地址应为 database=people[;key=value...]');
  return parseKeyValues(rest.slice('people;'.length), true);
}

function parseSearchQuery(query) {
  const raw = String(query ?? '').trim();
  if (!raw) throw invalidRef('查询不能为空');
  if (!raw.includes('=')) return { title: raw };
  return parseKeyValues(raw, false);
}

function textJson(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  const text = parts.map((part) => part?.text ?? '').join('').trim();
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    throw Object.assign(new Error('上游返回了非 JSON 内容'), { code: 'UPSTREAM_INVALID_RESPONSE' });
  }
}

function parsePayload(result) {
  if (result?.isError) throw upstreamError(result);
  const payload = result?.structuredContent ?? textJson(result);
  if (payload === undefined || payload === null) {
    throw Object.assign(new Error('上游未返回可用数据'), { code: 'UPSTREAM_INVALID_RESPONSE' });
  }
  return payload;
}

function upstreamError(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  const message = oneLine(parts.map((part) => part?.text ?? '').join(' ')).slice(0, 500) || '上游返回错误';
  if (/unauthor|forbidden|authentication|invalid.*(api.?key|token)|api.?key|oauth|bearer|\b401\b|\b403\b|subscription|payment|quota|credit/i.test(message)) {
    return Object.assign(new Error(message), { code: 'OBJECT_AUTH_REQUIRED' });
  }
  if (/not found|\b404\b|no (matching )?(person|contact|result)|could not find/i.test(message)) {
    return notFound(message);
  }
  return Object.assign(new Error(message), { code: 'UPSTREAM_ERROR' });
}

async function callTool(ctx, name, args) {
  try {
    return await ctx.mcp.call(name, args);
  } catch (error) {
    const message = oneLine(error?.message) || `调用 ${name} 失败`;
    throw Object.assign(new Error(message), { code: 'UPSTREAM_UNAVAILABLE' });
  }
}

async function searchPeople(ctx, params) {
  const result = await callTool(ctx, 'search_people', params);
  return parsePayload(result);
}

function pickString(obj, keys) {
  if (!isObj(obj)) return '';
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function canonicalEmail(value) {
  const email = oneLine(value).toLowerCase();
  return isValidEmail(email) ? email : '';
}

function canonicalLinkedIn(raw) {
  const value = oneLine(raw);
  const input = /^https?:\/\//i.test(value) ? value : `https://${value}`;
  try {
    const url = new URL(input);
    const host = url.hostname.toLowerCase();
    if (host !== 'linkedin.com' && !host.endsWith('.linkedin.com')) return '';
    if (!url.pathname.toLowerCase().startsWith('/in/')) return '';
    url.search = '';
    url.hash = '';
    return url.toString().replace(/\/$/, '');
  } catch {
    return '';
  }
}

function linkedinOf(person) {
  if (!isObj(person)) return '';
  for (const key of LINKEDIN_KEYS) {
    const value = person[key];
    if (typeof value === 'string') {
      const url = canonicalLinkedIn(value);
      if (url) return url;
    }
  }
  return '';
}

function firstEmail(value) {
  if (typeof value === 'string') return canonicalEmail(value);
  const list = Array.isArray(value) ? value : (isObj(value) ? Object.values(value) : []);
  for (const item of list) {
    if (typeof item === 'string') {
      const email = canonicalEmail(item);
      if (email) return email;
    } else if (isObj(item)) {
      const email = canonicalEmail(pickString(item, ['email', 'address', 'value']));
      if (email) return email;
    }
  }
  return '';
}

function emailOf(person) {
  if (!isObj(person)) return '';
  for (const key of EMAIL_KEYS) {
    const email = firstEmail(person[key]);
    if (email) return email;
  }
  return '';
}

function companyOf(person) {
  const value = person.company;
  if (typeof value === 'string') return value.trim();
  const nested = pickString(value, ['name', 'company_name']);
  return nested || pickString(person, ['company_name', 'current_company', 'organization', 'employer']);
}

function personText(person) {
  const first = pickString(person, ['first_name']);
  const last = pickString(person, ['last_name']);
  const name = oneLine(`${first} ${last}`) || pickString(person, ['full_name', 'name', 'fullName', 'display_name']);
  const title = pickString(person, ['title', 'job_title', 'current_title', 'headline', 'position']);
  const company = companyOf(person);
  const email = emailOf(person);
  return oneLine([name, title, company, email].filter(Boolean).join(' · ')) || 'B2B 联系人';
}

function personRef(person) {
  const linkedin = linkedinOf(person);
  if (linkedin) return contactRefFor('linkedin', linkedin);
  const email = emailOf(person);
  return email ? contactRefFor('email', email) : '';
}

function personToItem(person) {
  const ref = personRef(person);
  if (!ref) return null;
  return { ref, text: personText(person) };
}

function unwrapPerson(payload) {
  let value = payload;
  for (let i = 0; i < 3; i++) {
    if (Array.isArray(value)) value = value[0];
    if (!isObj(value)) return value;
    const key = WRAP_KEYS.find((name) => isObj(value[name]));
    if (!key) return value;
    value = value[key];
  }
  return value;
}

async function enrichPerson(ctx, args) {
  const result = await callTool(ctx, 'enrich_person', args);
  const person = unwrapPerson(parsePayload(result));
  if (!isObj(person) || Object.keys(person).length === 0) throw notFound('未找到联系人');
  return person;
}

function contactLinks(person, kind, id) {
  if (kind === 'email') return { email: { ref: emailRefFor(id), text: id } };
  const email = emailOf(person);
  return email ? { email: { ref: emailRefFor(email), text: email } } : undefined;
}

async function resolveContact(rest, ctx) {
  const match = /^(linkedin|email)=(.+)$/.exec(rest);
  if (!match) throw invalidRef('联系人地址应为 linkedin=... 或 email=...');
  const kind = match[1];
  const raw = decodePart(match[2], true);
  const id = kind === 'linkedin' ? canonicalLinkedIn(raw) : canonicalEmail(raw);
  if (!id) throw invalidRef(kind === 'linkedin' ? 'LinkedIn 主页地址无效' : '邮箱地址无效');
  const args = kind === 'linkedin' ? { linkedin_url: id } : { email: id };
  const person = await enrichPerson(ctx, args);
  return {
    type: 'contact',
    data: { identifier: { kind, value: id }, profile: person },
    links: contactLinks(person, kind, id)
  };
}

async function resolveEmail(rest, ctx) {
  const address = canonicalEmail(decodePart(rest, true));
  if (!address) throw invalidRef('邮箱地址无效');
  const person = await enrichPerson(ctx, { email: address });
  return {
    type: 'email',
    data: { address, profile: person },
    links: { contact: { ref: contactRefFor('email', address), text: personText(person) } }
  };
}

function firstArray(value, depth = 0) {
  if (Array.isArray(value)) return value;
  if (depth >= 2 || !isObj(value)) return [];
  for (const key of LIST_KEYS) {
    const found = firstArray(value[key], depth + 1);
    if (found.length) return found;
  }
  return [];
}

function totalFrom(payload) {
  for (const source of [payload, payload?.data]) {
    if (!isObj(source)) continue;
    for (const key of ['total', 'total_count', 'totalCount', 'total_results']) {
      const value = source[key];
      if (Number.isInteger(value) && value >= 0) return value;
    }
  }
  return null;
}

function databaseRef(params) {
  const parts = ['database=people'];
  for (const key of FILTER_ORDER) {
    const value = params[key];
    if (value === undefined) continue;
    if (key === 'offset' && value === 0) continue;
    parts.push(`${key}=${encodeURIComponent(String(value))}`);
  }
  return `${ADAPTER}@${parts.join(';')}`;
}

function collectionLinks(params, count, total) {
  const links = {};
  const limit = params.limit;
  const offset = params.offset;
  if (offset > 0) {
    links.prev = { ref: databaseRef({ ...params, offset: Math.max(0, offset - limit) }), text: '上一页' };
  }
  const hasMore = total !== null ? offset + count < total : count === limit;
  if (hasMore && count > 0) {
    links.next = { ref: databaseRef({ ...params, offset: offset + limit }), text: '下一页' };
  }
  return Object.keys(links).length ? links : undefined;
}

async function resolveDatabase(rest, ctx) {
  const params = parseDatabase(rest);
  const requestedLimit = params.limit ?? 10;
  if (requestedLimit < 1) throw invalidRef('limit 应大于 0');
  params.limit = Math.min(requestedLimit, 50);
  params.offset = params.offset ?? 0;
  const payload = await searchPeople(ctx, params);
  const rows = firstArray(payload);
  const items = rows.map(personToItem).filter(Boolean);
  const total = totalFrom(payload);
  const data = { items, limit: params.limit, offset: params.offset };
  if (total !== null) data.total = total;
  return { type: 'database', data, links: collectionLinks(params, rows.length, total) };
}

export async function resolve(address, _options, ctx) {
  const match = /^(contact|email|database)=(.+)$/.exec(String(address ?? ''));
  if (!match) throw invalidRef('未知地址');
  if (match[1] === 'contact') return resolveContact(match[2], ctx);
  if (match[1] === 'email') return resolveEmail(match[2], ctx);
  return resolveDatabase(match[2], ctx);
}

export const engine = {
  id: ENGINE_ID,
  group: 'gateway.search',
  name: ADAPTER,
  displayName: 'Outbound System B2B 联系人',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: [
      'VP Sales',
      'title=VP Sales; industry=Software Development; country=United States; verified=true',
      'title=CTO; has_cell=true'
    ]
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const params = parseSearchQuery(query);
        const requested = Number(options?.recallLimit);
        const limit = Number.isInteger(requested) && requested > 0 ? Math.min(requested, 50) : 10;
        params.limit = limit;
        delete params.offset;
        const payload = await searchPeople(ctx, params);
        const results = firstArray(payload).map(personToItem).filter(Boolean);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: oneLine(error?.message) || '查询失败' }
        };
      }
    }
  }
};
