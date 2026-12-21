const ADAPTER_ID = 'ouragents-chat-1c61eb4a';
const ENGINE_NAME = 'ouragents-chat-1c61eb4a';
const MAX_THREAD_PAGES = 50;
const IDENTITY_RE = /^(?:@[A-Za-z0-9_][A-Za-z0-9_.+-]*|[^@\s/]+@[^@\s/]+\.[^@\s/]+)$/;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function looksLikeAuth(text) {
  return /unauthor|forbidden|invalid_grant|invalid_client|login|sign.?in|auth required|401|403/i.test(text);
}

function errorText(result) {
  const content = Array.isArray(result && result.content) ? result.content : [];
  const text = content.map((part) => (part && typeof part.text === 'string' ? part.text : '')).join(' ');
  return oneLine(text);
}

function payloadOf(result) {
  if (result && result.isError) {
    const text = errorText(result);
    const code = looksLikeAuth(text) ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR';
    throw fail(code, `上游返回错误: ${text || '未知错误'}`);
  }
  if (result && result.structuredContent) return result.structuredContent;
  const content = Array.isArray(result && result.content) ? result.content : [];
  const text = content.map((part) => (part && typeof part.text === 'string' ? part.text : '')).join('\n').trim();
  if (!text) throw fail('UPSTREAM_ERROR', '上游返回空结果');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function callTool(ctx, name, args) {
  const result = await ctx.mcp.call(name, args);
  return payloadOf(result);
}

function arrayField(value, keys) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return null;
  for (const key of keys) {
    if (Array.isArray(value[key])) return value[key];
  }
  return null;
}

function findArray(data, keys) {
  const direct = arrayField(data, keys);
  if (direct) return direct;
  for (const nestedKey of ['thread', 'page', 'data']) {
    const nested = arrayField(data && data[nestedKey], keys);
    if (nested) return nested;
  }
  return null;
}

function textField(row, key) {
  const value = row && row[key];
  return typeof value === 'string' ? value.trim() : '';
}

function decodeComponent(value, label) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw fail('OBJECT_INVALID_REF', `${label} 编码无效`);
  }
}

function parseIdentity(encoded) {
  const identity = decodeComponent(encoded, '地址');
  if (!IDENTITY_RE.test(identity)) throw fail('OBJECT_INVALID_REF', '地址必须是邮箱或 @handle');
  return identity;
}

function addressRef(identity) {
  return `${ADAPTER_ID}@address=${encodeURIComponent(identity)}`;
}

function chatRef(asAddress, threadId, cursor) {
  const base = `${ADAPTER_ID}@chat=${encodeURIComponent(asAddress)}/${encodeURIComponent(threadId)}`;
  return cursor ? `${base}?cursor=${encodeURIComponent(cursor)}` : base;
}

function findPerson(data, identity) {
  const rows = findArray(data, ['results', 'people', 'identities', 'items', 'checks', 'lookups']);
  if (rows) {
    const matched = rows.find((row) => row && typeof row === 'object'
      && [row.identity, row.input, row.query, row.address, row.handle].includes(identity));
    if (matched) return matched;
    if (rows.length === 1 && rows[0] && typeof rows[0] === 'object' && 'has_account' in rows[0]) return rows[0];
  }
  if (data && typeof data === 'object' && 'has_account' in data) return data;
  return null;
}

async function resolveAddress(identity, ctx) {
  const data = await callTool(ctx, 'check_people', { identities: [identity] });
  const person = findPerson(data, identity);
  if (!person) throw fail('UPSTREAM_ERROR', '上游未返回对应地址的精确查询结果');
  if (person.has_account === false || person.found === false) {
    throw fail('OBJECT_NOT_FOUND', `OurAgents.chat 上没有精确拼写为 ${identity} 的地址`);
  }
  return { type: 'address', data: person };
}

function nextCursorOf(data) {
  if (typeof data.next_cursor === 'string') return data.next_cursor;
  if (typeof (data.page && data.page.next_cursor) === 'string') return data.page.next_cursor;
  if (typeof (data.thread && data.thread.next_cursor) === 'string') return data.thread.next_cursor;
  return '';
}

function hasMoreOf(data) {
  return data.has_more === true
    || (data.page && data.page.has_more === true)
    || (data.thread && data.thread.has_more === true);
}

async function fetchThreadPage(ctx, asAddress, threadId, cursor) {
  const args = { as_address: asAddress, thread_id: threadId };
  if (cursor) args.cursor = cursor;
  const data = await callTool(ctx, 'read_thread', args);
  if (!data || typeof data !== 'object') throw fail('UPSTREAM_ERROR', '上游未返回会话对象');
  return data;
}

function chatLinks(data, asAddress, threadId) {
  const cursor = nextCursorOf(data);
  if (!hasMoreOf(data) || !cursor) return undefined;
  return { next: { ref: chatRef(asAddress, threadId, cursor), text: '会话的下一页消息' } };
}

async function resolveChat(match, ctx) {
  const asAddress = parseIdentity(match[1]);
  const threadId = decodeComponent(match[2], '会话标识');
  if (!threadId) throw fail('OBJECT_INVALID_REF', '会话标识不能为空');
  const cursor = match[3] ? decodeComponent(match[3], '分页游标') : '';
  const data = await fetchThreadPage(ctx, asAddress, threadId, cursor);
  const links = chatLinks(data, asAddress, threadId);
  return links ? { type: 'chat', data, links } : { type: 'chat', data };
}

function threadMessages(data) {
  return findArray(data, ['messages']) || [];
}

async function resolveMessage(match, ctx) {
  const asAddress = parseIdentity(match[1]);
  const threadId = decodeComponent(match[2], '会话标识');
  const seq = Number(match[3]);
  let cursor = '';
  for (let pageIndex = 0; pageIndex < MAX_THREAD_PAGES; pageIndex += 1) {
    const page = await fetchThreadPage(ctx, asAddress, threadId, cursor);
    const message = threadMessages(page).find((item) => Number(item && item.seq) === seq);
    if (message) {
      return {
        type: 'message',
        data: message,
        links: { chat: { ref: chatRef(asAddress, threadId), text: '消息所在会话' } }
      };
    }
    const next = nextCursorOf(page);
    if (!hasMoreOf(page) || !next || next === cursor) break;
    cursor = next;
  }
  throw fail('OBJECT_NOT_FOUND', `会话 ${threadId} 中未找到序号为 ${seq} 的消息`);
}

export async function resolve(address, context, ctx) {
  if (typeof address !== 'string') throw fail('OBJECT_INVALID_REF', '地址必须是字符串');
  const addressMatch = /^address=([^/?#]+)$/.exec(address);
  if (addressMatch) return resolveAddress(parseIdentity(addressMatch[1]), ctx);
  const chatMatch = /^chat=([^/]+)\/([^/?]+)(?:\?cursor=(.+))?$/.exec(address);
  if (chatMatch) return resolveChat(chatMatch, ctx);
  const messageMatch = /^message=([^/]+)\/([^/]+)\/(\d+)$/.exec(address);
  if (messageMatch) return resolveMessage(messageMatch, ctx);
  throw fail('OBJECT_INVALID_REF', `未知地址: ${address}`);
}

function recallLimit(options) {
  const value = Number(options && options.recallLimit);
  if (!Number.isFinite(value) || value <= 0) return 10;
  return Math.min(Math.floor(value), 50);
}

function candidateFrom(row) {
  if (!row || typeof row !== 'object') return null;
  const identity = textField(row, 'identity');
  if (!identity) return null;
  const name = textField(row, 'name');
  const verified = textField(row, 'verified_identity');
  const parts = [];
  if (name) parts.push(name);
  if (verified) parts.push(`身份 ${verified}`);
  parts.push(identity);
  return { ref: addressRef(identity), text: oneLine(parts.join(' | ')) };
}

function searchFailure(started, error) {
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: { kind: 'api', message: oneLine((error && error.message) || String(error)) || '搜索失败' }
  };
}

export const engine = {
  id: `gateway.search:${ENGINE_NAME}`,
  group: 'gateway.search',
  name: ENGINE_NAME,
  displayName: 'OurAgents.chat 名录',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['Alex', '@alex', 'alex@example.com']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const keyword = oneLine(query);
        if (!keyword) throw new Error('查询词不能为空');
        const data = await callTool(ctx, 'search_listings', { query: keyword });
        const rows = findArray(data, ['results', 'listings', 'people', 'items']);
        if (!rows) throw fail('UPSTREAM_ERROR', '上游未返回名录候选数组');
        const limit = recallLimit(options);
        const results = [];
        for (const row of rows) {
          if (results.length >= limit) break;
          const candidate = candidateFrom(row);
          if (candidate) results.push(candidate);
        }
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return searchFailure(started, error);
      }
    }
  }
};
