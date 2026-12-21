const ADAPTER = 'briefsenden-com-21921ecc';
const POST_PAGE_SIZE = 20;
const ADDRESS_PAGE_SIZE = 25;
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const AUTH_PATTERN = /401|403|unauthor|forbidden|invalid api key|api key|oauth|token|insufficient scope|permission/i;
const NOT_FOUND_PATTERN = /not found|404|nicht gefunden|existiert nicht/i;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function sanitizeLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function firstText(...values) {
  for (const value of values) {
    const text = sanitizeLine(value);
    if (text) return text;
  }
  return '';
}

function parseRef(type, address) {
  const prefix = `${type}=`;
  if (typeof address !== 'string' || !address.startsWith(prefix)) {
    throw fail('未知地址', 'OBJECT_INVALID_REF');
  }
  const value = address.slice(prefix.length);
  if (!value) throw fail('地址缺少标识', 'OBJECT_INVALID_REF');
  return value;
}

function parseId(type, address) {
  const value = parseRef(type, address);
  if (!ID_PATTERN.test(value)) throw fail('对象标识格式无效', 'OBJECT_INVALID_REF');
  return value;
}

function parsePage(type, address) {
  const value = parseRef(type, address);
  const match = /^page:(\d+)$/.exec(value);
  if (!match) throw fail('页码地址格式应为 page:<正整数>', 'OBJECT_INVALID_REF');
  const page = Number(match[1]);
  if (!Number.isSafeInteger(page) || page < 1) throw fail('页码必须是正整数', 'OBJECT_INVALID_REF');
  return page;
}

function resultText(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  return parts
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function parsePayload(result) {
  if (result?.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = resultText(result);
  if (!text) throw fail('上游返回为空', 'OBJECT_UPSTREAM');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游返回不是 JSON', 'OBJECT_UPSTREAM');
  }
}

function upstreamFailure(result, fallbackCode, fallbackLabel) {
  const detail = resultText(result) || '上游未提供错误详情';
  const message = `${fallbackLabel}：${detail}`;
  if (AUTH_PATTERN.test(detail)) return fail(message, 'OBJECT_AUTH_REQUIRED');
  if (NOT_FOUND_PATTERN.test(detail)) return fail(message, 'OBJECT_NOT_FOUND');
  return fail(message, fallbackCode || 'OBJECT_UPSTREAM');
}

async function callTool(ctx, name, args, options = {}) {
  let result;
  try {
    result = await ctx.mcp.call(name, args);
  } catch (error) {
    throw fail(`调用 ${name} 失败：${sanitizeLine(error?.message) || '网络或网关错误'}`, 'OBJECT_UPSTREAM');
  }
  if (result?.isError) {
    throw upstreamFailure(result, options.code, options.label || `调用 ${name} 失败`);
  }
  return parsePayload(result);
}

function toList(payload, keys) {
  if (Array.isArray(payload)) return payload;
  for (const key of keys) {
    if (Array.isArray(payload?.[key])) return payload[key];
  }
  throw fail('上游列表响应格式无法识别', 'OBJECT_UPSTREAM');
}

async function listLetters(ctx, args) {
  const payload = await callTool(ctx, 'list_letters', args, { label: '读取信件列表失败' });
  return toList(payload, ['letters', 'items']);
}

async function listAddresses(ctx) {
  const payload = await callTool(ctx, 'list_addresses', {}, { label: '读取地址簿失败' });
  return toList(payload, ['addresses', 'items']);
}

function idOf(record) {
  if (!record || typeof record !== 'object') return null;
  const raw = record.id;
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw);
  if (typeof raw !== 'string') return null;
  return ID_PATTERN.test(raw) ? raw : null;
}

function recipientText(letter) {
  const recipient = letter.recipient;
  if (Array.isArray(recipient)) {
    return sanitizeLine(recipient.filter((line) => typeof line === 'string').join(' · '));
  }
  if (typeof recipient === 'string') return sanitizeLine(recipient);
  const lines = [letter.recipientLine1, letter.recipientLine2, letter.recipientLine3, letter.recipientCity]
    .filter((line) => typeof line === 'string');
  return sanitizeLine(lines.join(' · '));
}

function postSummary(letter) {
  const recipient = recipientText(letter);
  const status = firstText(letter.status) || '状态未知';
  const date = firstText(letter.sendAt, letter.createdAt, letter.sentAt);
  const parts = [recipient || '未命名信件', status];
  if (date) parts.push(date);
  if (letter.costCoins != null) parts.push(`${letter.costCoins} Coins`);
  return sanitizeLine(parts.join(' · '));
}

function addressSummary(record) {
  const person = [record.firstName, record.lastName].filter(Boolean).join(' ');
  const name = firstText(record.company, record.name, person, '地址');
  const city = [record.zip, record.city].filter(Boolean).join(' ');
  return sanitizeLine([name, record.street, city].filter(Boolean).join(' · '));
}

function refsFromRecords(records, type, summarize, limit) {
  const out = [];
  for (const record of records) {
    if (out.length >= limit) break;
    const id = idOf(record);
    if (!id) continue;
    out.push({ ref: `${ADAPTER}@${type}=${id}`, text: summarize(record) });
  }
  return out;
}

function paginationLinks(type, page, hasNext) {
  const links = {};
  if (page > 1) links.prev = { ref: `${ADAPTER}@${type}=page:${page - 1}` };
  if (hasNext) links.next = { ref: `${ADAPTER}@${type}=page:${page + 1}` };
  return Object.keys(links).length > 0 ? links : undefined;
}

async function resolvePost(ctx, address) {
  const id = parseId('post', address);
  const payload = await callTool(ctx, 'get_letter', { id }, {
    code: 'OBJECT_NOT_FOUND',
    label: '读取信件失败'
  });
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw fail('上游未返回信件对象', 'OBJECT_UPSTREAM');
  }
  return { type: 'post', data: payload };
}

async function resolvePostList(ctx, address) {
  const page = parsePage('post_list', address);
  const letters = await listLetters(ctx, { skip: (page - 1) * POST_PAGE_SIZE, take: POST_PAGE_SIZE });
  const items = refsFromRecords(letters, 'post', postSummary, POST_PAGE_SIZE);
  const links = paginationLinks('post_list', page, letters.length === POST_PAGE_SIZE);
  return links
    ? { type: 'post_list', data: { items }, links }
    : { type: 'post_list', data: { items } };
}

async function resolveAddress(ctx, address) {
  const id = parseId('address', address);
  const addresses = await listAddresses(ctx);
  const record = addresses.find((item) => idOf(item) === id);
  if (!record) throw fail('地址簿中找不到该地址', 'OBJECT_NOT_FOUND');
  return { type: 'address', data: record };
}

async function resolveAddressBook(ctx, address) {
  const page = parsePage('address_book', address);
  const addresses = await listAddresses(ctx);
  const start = (page - 1) * ADDRESS_PAGE_SIZE;
  const slice = addresses.slice(start, start + ADDRESS_PAGE_SIZE);
  const items = refsFromRecords(slice, 'address', addressSummary, ADDRESS_PAGE_SIZE);
  const links = paginationLinks('address_book', page, start + slice.length < addresses.length);
  return links
    ? { type: 'address_book', data: { items }, links }
    : { type: 'address_book', data: { items } };
}

function queryTokens(query) {
  return sanitizeLine(query).toLowerCase().split(' ').filter(Boolean);
}

function matchesQuery(record, tokens) {
  const haystack = JSON.stringify(record).toLowerCase();
  return tokens.every((token) => haystack.includes(token));
}

function searchLimit(value) {
  const raw = Number(value);
  if (!Number.isFinite(raw) || raw <= 0) return 10;
  return Math.min(Math.floor(raw), 50);
}

async function searchAll(ctx, query, limit) {
  const tokens = queryTokens(query);
  const postPromise = listLetters(ctx, { search: query, take: limit })
    .then((letters) => refsFromRecords(letters, 'post', postSummary, limit));
  const addressPromise = listAddresses(ctx)
    .then((all) => refsFromRecords(
      all.filter((record) => matchesQuery(record, tokens)),
      'address',
      addressSummary,
      limit
    ));
  const settled = await Promise.allSettled([postPromise, addressPromise]);
  const posts = settled[0].status === 'fulfilled' ? settled[0].value : [];
  const addresses = settled[1].status === 'fulfilled' ? settled[1].value : [];
  if (settled.every((entry) => entry.status === 'rejected')) throw settled[0].reason;
  return [...posts, ...addresses].slice(0, limit);
}

const RESOLVERS = [
  ['post_list=', resolvePostList],
  ['post=', resolvePost],
  ['address_book=', resolveAddressBook],
  ['address=', resolveAddress]
];

export async function resolve(address, _options, ctx) {
  try {
    if (typeof address !== 'string') throw fail('未知地址', 'OBJECT_INVALID_REF');
    for (const [prefix, reader] of RESOLVERS) {
      if (address.startsWith(prefix)) return await reader(ctx, address);
    }
    throw fail('未知地址', 'OBJECT_INVALID_REF');
  } catch (error) {
    if (error?.code) throw error;
    throw fail(error?.message || '读取失败', 'OBJECT_UPSTREAM');
  }
}

export const engine = {
  id: 'gateway.search:briefsenden',
  group: 'gateway.search',
  name: 'briefsenden',
  displayName: 'briefsenden.com 信件与地址',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Stadtwerke Kündigung', 'Finanzamt Berlin', 'Musterstraße 12']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const text = typeof query === 'string' ? query.trim() : '';
        if (!text) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'api', message: '搜索词不能为空' }
          };
        }
        const results = await searchAll(ctx, text, searchLimit(options?.recallLimit));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: sanitizeLine(error?.message) || '搜索失败' }
        };
      }
    }
  }
};
