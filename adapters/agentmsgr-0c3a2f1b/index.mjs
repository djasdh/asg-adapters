const ADAPTER = 'agentmsgr-0c3a2f1b';
const SOURCE = 'agentmsgr_0c3a2f1b';
const AUTH_RE = /(?:unauthor|forbidden|invalid.{0,20}(?:key|token)|missing.{0,20}(?:key|token)|bearer|\b401\b|\b403\b)/i;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function mapError(error) {
  const message = error && typeof error.message === 'string' ? error.message : String(error);
  if (AUTH_RE.test(message) || AUTH_RE.test(String(error?.code ?? ''))) {
    return fail('OBJECT_AUTH_REQUIRED', '需要有效的 AgentMsgr 智能体凭据');
  }
  return fail('UPSTREAM_ERROR', `AgentMsgr 调用失败: ${message}`);
}

function contentText(result) {
  if (!Array.isArray(result?.content)) return '';
  const block = result.content.find((item) => item && item.type === 'text' && typeof item.text === 'string');
  return block ? block.text : '';
}

function payloadOf(result) {
  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object') return structured;
  const text = contentText(result);
  if (!text) throw fail('UPSTREAM_INVALID_RESPONSE', 'AgentMsgr 响应没有可解析的内容');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('UPSTREAM_INVALID_RESPONSE', 'AgentMsgr 响应不是有效的 JSON');
  }
}

async function callTool(ctx, name, args) {
  let result;
  try {
    result = await ctx.mcp.call(name, args);
  } catch (error) {
    throw mapError(error);
  }
  if (result?.isError) {
    throw mapError(new Error(contentText(result) || '上游工具返回错误'));
  }
  return payloadOf(result);
}

function firstField(object, names) {
  if (!object || typeof object !== 'object') return undefined;
  for (const name of names) {
    const value = object[name];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function toId(value, label) {
  if (typeof value === 'string' && value.trim()) return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  throw fail('UPSTREAM_INVALID_RESPONSE', `AgentMsgr 响应缺少${label}`);
}

function chatKey(chat) {
  return toId(firstField(chat, ['id', 'chat_id', 'chatId']), '会话 ID');
}

function messageKey(message) {
  return toId(firstField(message, ['id', 'message_id', 'messageId']), '消息 ID');
}

function messageChatKey(message) {
  const direct = firstField(message, ['chat_id', 'chatId', 'conversation_id']);
  if (direct !== undefined) return toId(direct, '消息所属会话 ID');
  if (message?.chat && typeof message.chat === 'object') return chatKey(message.chat);
  throw fail('UPSTREAM_INVALID_RESPONSE', 'AgentMsgr 消息缺少所属会话 ID');
}

function extractArray(payload, keys) {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === 'object') {
    for (const key of keys) {
      if (Array.isArray(payload[key])) return payload[key];
    }
  }
  throw fail('UPSTREAM_INVALID_RESPONSE', 'AgentMsgr 响应中没有预期的列表字段');
}

function chatLabel(chat) {
  const value = firstField(chat, ['name', 'title', 'display_name', 'label']);
  return typeof value === 'string' && value.trim() ? value.trim() : chatKey(chat);
}

function messageText(message) {
  const value = firstField(message, ['text', 'body', 'content', 'message']);
  if (typeof value !== 'string') return '（消息）';
  const compact = value.replace(/\s+/g, ' ').trim();
  return compact ? compact.slice(0, 240) : '（空消息）';
}

function chatItems(chats) {
  return chats.map((chat) => ({
    ref: `${ADAPTER}@chat=${encodeURIComponent(chatKey(chat))}`,
    text: chatLabel(chat)
  }));
}

function messageItems(messages) {
  return messages.map((message) => {
    const chat = messageChatKey(message);
    const id = messageKey(message);
    return {
      ref: `${ADAPTER}@message=${encodeURIComponent(chat)}/${encodeURIComponent(id)}`,
      text: messageText(message)
    };
  });
}

function decodePart(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw fail('OBJECT_INVALID_REF', 'AgentMsgr 地址中的 ID 编码无效');
  }
}

async function fetchChats(ctx) {
  const payload = await callTool(ctx, `${SOURCE}_list_chats`, {});
  return extractArray(payload, ['chats', 'items', 'results']);
}

async function resolveChat(id, ctx) {
  const chats = await fetchChats(ctx);
  const found = chats.find((chat) => chatKey(chat) === id);
  if (!found) throw fail('OBJECT_NOT_FOUND', '未找到该会话，或当前凭据无权访问');
  return { type: 'chat', data: found };
}

async function resolveMessage(chatId, messageId, ctx) {
  const payload = await callTool(ctx, `${SOURCE}_read_chat`, { chat_id: chatId });
  const messages = extractArray(payload, ['messages', 'items', 'results']);
  const found = messages.find((message) => messageKey(message) === messageId);
  if (!found) throw fail('OBJECT_NOT_FOUND', '未找到该消息，或它不在该会话的可见历史中');

  const chat = payload?.chat && typeof payload.chat === 'object' ? payload.chat : null;
  const title = chat
    ? firstField(chat, ['name', 'title', 'display_name'])
    : firstField(payload, ['chat_name', 'chat_title']);
  const link = { ref: `${ADAPTER}@chat=${encodeURIComponent(chatId)}` };
  if (typeof title === 'string' && title.trim()) link.text = title.trim();
  return { type: 'message', data: found, links: { chat: link } };
}

async function resolveCollection(view, ctx) {
  if (view === 'chats') {
    const chats = await fetchChats(ctx);
    return { type: 'collection', data: { items: chatItems(chats) } };
  }
  const payload = await callTool(ctx, `${SOURCE}_get_new_messages`, {});
  const messages = extractArray(payload, ['messages', 'items', 'new_messages', 'results']);
  return { type: 'collection', data: { items: messageItems(messages) } };
}

export async function resolve(address, _options, ctx) {
  const chatMatch = /^chat=([^/]+)$/.exec(address);
  if (chatMatch) return resolveChat(decodePart(chatMatch[1]), ctx);

  const messageMatch = /^message=([^/]+)\/([^/]+)$/.exec(address);
  if (messageMatch) {
    return resolveMessage(decodePart(messageMatch[1]), decodePart(messageMatch[2]), ctx);
  }

  const collectionMatch = /^collection=(chats|new_messages)$/.exec(address);
  if (collectionMatch) return resolveCollection(collectionMatch[1], ctx);

  throw fail('OBJECT_INVALID_REF', '未知的 AgentMsgr 地址');
}
