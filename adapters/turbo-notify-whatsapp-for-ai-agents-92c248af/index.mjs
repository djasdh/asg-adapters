const ADAPTER_ID = 'turbo-notify-whatsapp-for-ai-agents-92c248af';
const REF_PREFIX = `${ADAPTER_ID}@`;
const AUTH_RE = /auth|unauthori[sz]ed|forbidden|401|403|api[ _-]?key|token/i;
const ADDRESS_RE = /^(number|message|contact)=(.+)$/;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function textOf(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const part = content.find((item) => typeof item?.text === 'string');
  return part ? part.text : '';
}

function parseResult(result) {
  if (result?.structuredContent != null) return result.structuredContent;
  const text = textOf(result);
  if (!text) throw fail('OBJECT_READ_FAILED', '上游未返回数据');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('OBJECT_READ_FAILED', '上游返回内容无法解析');
  }
}

function upstreamError(message) {
  const reason = message || '上游读取失败';
  if (AUTH_RE.test(reason)) return fail('OBJECT_AUTH_REQUIRED', reason);
  return fail('OBJECT_READ_FAILED', reason);
}

async function call(ctx, tool, args) {
  const result = await ctx.mcp.call(tool, args);
  if (result?.isError) throw upstreamError(textOf(result) || '上游工具返回错误');
  return parseResult(result);
}

function pick(item, keys) {
  for (const key of keys) {
    const value = item?.[key];
    if (typeof value === 'string' || typeof value === 'number') {
      if (String(value) !== '') return String(value);
    }
  }
  return null;
}

function listFrom(data, key) {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.[key])) return data[key];
  if (Array.isArray(data?.data)) return data.data;
  if (Array.isArray(data?.data?.[key])) return data.data[key];
  return [];
}

function nextCursor(data) {
  return (
    pick(data, ['next_cursor', 'nextCursor', 'next']) ||
    pick(data?.pagination, ['next_cursor', 'nextCursor', 'next'])
  );
}

function refOf(type, rawId) {
  return `${REF_PREFIX}${type}=${encodeURIComponent(String(rawId))}`;
}

function decodeId(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw fail('OBJECT_INVALID_REF', '地址编码无效');
  }
}

function numberMatches(item, id) {
  if (id === 'main' && (item?.is_main === true || item?.main === true)) return true;
  return ['id', 'number_id', 'number', 'phone', 'name', 'label'].some(
    (key) => pick(item, [key]) === id,
  );
}

async function resolveNumber(id, ctx) {
  const data = await call(ctx, 'list_numbers', {});
  const items = listFrom(data, 'numbers');
  let found = items.find((item) => numberMatches(item, id)) || null;
  if (!found && id === 'main' && items.length === 1) found = items[0];
  if (!found) throw fail('OBJECT_NOT_FOUND', `未找到号码：${id}`);
  return { type: 'number', data: found };
}

function messageId(item) {
  return pick(item, ['id', 'message_id']);
}

async function findMessage(id, ctx) {
  let cursor = null;
  for (let page = 0; page < 8; page += 1) {
    const args = cursor ? { limit: 50, cursor } : { limit: 50 };
    const data = await call(ctx, 'list_messages', args);
    const items = listFrom(data, 'messages');
    const hit = items.find((item) => messageId(item) === id);
    if (hit) return hit;
    cursor = nextCursor(data);
    if (!cursor) break;
  }
  return null;
}

async function resolveMessage(id, ctx) {
  const data = await findMessage(id, ctx);
  if (!data) throw fail('OBJECT_NOT_FOUND', `未找到消息：${id}`);
  const contactId = pick(data, ['contact_id']);
  if (!contactId) return { type: 'message', data };
  return {
    type: 'message',
    data,
    links: {
      contact: {
        ref: refOf('contact', contactId),
        text: '联系人',
      },
    },
  };
}

function contactMatches(item, id) {
  return ['contact_id', 'id'].some((key) => pick(item, [key]) === id);
}

async function resolveContact(id, ctx) {
  let cursor = null;
  for (let page = 0; page < 8; page += 1) {
    const args = cursor ? { cursor } : {};
    const data = await call(ctx, 'list_contacts', args);
    const items = listFrom(data, 'contacts');
    const found = items.find((item) => contactMatches(item, id));
    if (found) return { type: 'contact', data: found };
    cursor = nextCursor(data);
    if (!cursor) break;
  }
  throw fail('OBJECT_NOT_FOUND', `未找到联系人：${id}`);
}

const RESOLVERS = {
  number: resolveNumber,
  message: resolveMessage,
  contact: resolveContact,
};

export async function resolve(address, _meta, ctx) {
  const match = ADDRESS_RE.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', `未知地址：${address}`);
  return RESOLVERS[match[1]](decodeId(match[2]), ctx);
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function messageText(item) {
  return oneLine(pick(item, ['text', 'body', 'content', 'caption', 'preview']) || '[无文本内容]');
}

function messageLabel(item) {
  return oneLine(
    pick(item, ['chat_name', 'chat', 'sender_name', 'sender', 'from_name', 'from']) || 'WhatsApp',
  );
}

function messageLine(item) {
  const at = pick(item, ['at', 'created_at', 'timestamp', 'time']);
  return [messageLabel(item), messageText(item), at ? `(${oneLine(at)})` : '']
    .filter(Boolean)
    .join(' · ');
}

function queryTokens(query) {
  return oneLine(query).toLowerCase().split(/\s+/).filter(Boolean);
}

function matchesTokens(item, tokens) {
  if (!tokens.length) return true;
  const haystack = `${messageLabel(item)} ${messageText(item)}`.toLowerCase();
  return tokens.some((token) => haystack.includes(token));
}

function recallLimitOf(options) {
  const raw = Number(options?.recallLimit);
  return Number.isFinite(raw) && raw > 0 ? Math.min(50, Math.floor(raw)) : 10;
}

export const engine = {
  id: 'gateway.search:turbo-notify',
  group: 'gateway.search',
  name: 'turbo-notify',
  displayName: 'Turbo Notify WhatsApp',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['客户的 WhatsApp 消息', 'invoice'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const data = await call(ctx, 'list_messages', { limit: 50 });
        const items = listFrom(data, 'messages').filter((item) => messageId(item));
        const tokens = queryTokens(query);
        let matched = items.filter((item) => matchesTokens(item, tokens));
        if (!matched.length) matched = items;
        const results = matched.slice(0, recallLimitOf(options)).map((item) => ({
          ref: refOf('message', messageId(item)),
          text: messageLine(item).slice(0, 500),
        }));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || '搜索失败' },
        };
      }
    },
  },
};
