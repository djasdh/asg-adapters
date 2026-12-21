const ADAPTER_ID = 'io-github-0xka13b-ms-contacts-63586ca7';
const SEARCH_ENGINE_ID = 'gateway.search:io-github-0xka13b-ms-contacts-63586ca7';
const GET_CONTACT = 'ms_contacts_63586ca7_get_contact';
const SEARCH_CONTACTS = 'ms_contacts_63586ca7_search_contacts';

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function str(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function firstNonEmpty(...values) {
  for (const value of values) {
    if (value) return value;
  }
  return '';
}

function listStrings(...values) {
  const out = [];
  for (const value of values.flat()) {
    const text = str(value);
    if (text) out.push(text);
  }
  return out;
}

function rawText(result) {
  const content = Array.isArray(result && result.content) ? result.content : [];
  const item = content.find(entry => entry && entry.type === 'text');
  return item && typeof item.text === 'string' ? item.text : '';
}

function decodeResult(result) {
  if (
    result &&
    result.structuredContent !== undefined &&
    result.structuredContent !== null
  ) {
    return result.structuredContent;
  }
  const text = rawText(result);
  if (!text) throw new Error('上游未返回可解析的数据');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游返回的数据不是 JSON');
  }
}

function resultMessage(result) {
  const content = Array.isArray(result && result.content) ? result.content : [];
  const text = content
    .map(entry => (entry && typeof entry.text === 'string' ? entry.text : ''))
    .filter(Boolean)
    .join(' ')
    .trim();
  return text ? text.slice(0, 600) : '上游工具返回错误';
}

function classifyError(text) {
  const message = text.toLowerCase();
  if (
    /(401|403|unauthori[sz]ed|forbidden|authenticat|login|token|consent|scope)/.test(
      message
    )
  ) {
    return fail(
      'OBJECT_AUTH_REQUIRED',
      '需要登录 Microsoft 账号或授予联系人读取权限'
    );
  }
  if (
    /(404|not[ _-]?found|does not exist|invalid[ _-]?id|malformed)/.test(message)
  ) {
    return fail('OBJECT_NOT_FOUND', '联系人不存在');
  }
  return fail('OBJECT_UPSTREAM_ERROR', '读取上游联系人失败');
}

async function callTool(name, args, ctx) {
  const result = await ctx.mcp.call(name, args);
  if (result && result.isError) throw classifyError(resultMessage(result));
  return decodeResult(result);
}

function pickContact(item) {
  if (!item || typeof item !== 'object') return null;
  const contact =
    item.contact && typeof item.contact === 'object' ? item.contact : item;
  return typeof contact.id === 'string' && contact.id.length > 0
    ? contact
    : null;
}

function extractList(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return null;
  for (const key of ['value', 'contacts', 'items', 'results']) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  return null;
}

function contactIdFromAddress(address) {
  if (typeof address !== 'string') {
    throw fail('OBJECT_INVALID_REF', '联系人地址格式无效');
  }
  const match = /^contact=([^\s]+)$/.exec(address);
  if (!match) {
    throw fail('OBJECT_INVALID_REF', '地址应为 contact=<联系人 ID>');
  }
  let id;
  try {
    id = decodeURIComponent(match[1]);
  } catch {
    throw fail('OBJECT_INVALID_REF', '联系人 ID 编码无效');
  }
  if (!id) throw fail('OBJECT_INVALID_REF', '联系人 ID 不能为空');
  return id;
}

export async function resolve(address, _options, ctx) {
  const id = contactIdFromAddress(address);
  const payload = await callTool(GET_CONTACT, { contact_id: id }, ctx);
  const contact = pickContact(payload);
  if (!contact) throw fail('OBJECT_NOT_FOUND', '联系人不存在');
  return { type: 'contact', data: contact };
}

function describe(contact) {
  const emails = listStrings(
    (contact.emailAddresses || []).map(entry => entry && entry.address)
  );
  const phones = listStrings(
    contact.mobilePhone,
    contact.businessPhones || []
  );
  const title = firstNonEmpty(
    str(contact.displayName),
    emails[0],
    str(contact.id)
  );
  const parts = [
    title,
    emails.join(', '),
    firstNonEmpty(phones[0]),
    str(contact.jobTitle),
    str(contact.companyName)
  ].filter(Boolean);
  return parts.join(' · ') || '联系人 ' + str(contact.id);
}

function recallLimit(options) {
  const requested =
    options && Number.isInteger(options.recallLimit)
      ? options.recallLimit
      : 10;
  return requested > 0 ? Math.min(requested, 50) : 10;
}

function toResult(contact) {
  return {
    ref:
      ADAPTER_ID +
      '@contact=' +
      encodeURIComponent(contact.id),
    text: describe(contact)
  };
}

function publicMessage(error) {
  return (
    (error && typeof error.message === 'string' && error.message) ||
    '搜索联系人失败'
  );
}

async function searchContacts(query, options, ctx) {
  const started = Date.now();
  const q = typeof query === 'string' ? query.trim() : '';
  if (!q) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: '查询不能为空' }
    };
  }
  try {
    const payload = await callTool(SEARCH_CONTACTS, { query: q }, ctx);
    const list = extractList(payload);
    if (!list) throw new Error('上游搜索返回格式异常');
    const results = list
      .map(pickContact)
      .filter(Boolean)
      .slice(0, recallLimit(options))
      .map(toResult);
    return {
      ok: true,
      latencyMs: Date.now() - started,
      results
    };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: publicMessage(error) }
    };
  }
}

export const engine = {
  id: SEARCH_ENGINE_ID,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'Microsoft 联系人',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['查找张三的联系方式', '搜索 alice@example.com']
    }
  ],
  runtime: {
    kind: 'search',
    search: searchContacts
  }
};
