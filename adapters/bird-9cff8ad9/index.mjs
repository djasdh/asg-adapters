const ADAPTER_ID = 'bird-9cff8ad9';
const ID = '[A-Za-z0-9_-]+';
const THREAD_REF = new RegExp(`^email_thread=(${ID})$`);
const MESSAGE_REF = new RegExp(`^email_message=(${ID})\\/(${ID})$`);

function invalidRef() {
  return Object.assign(new Error('未知地址'), { code: 'OBJECT_INVALID_REF' });
}

function errorMessage(result) {
  const text = result?.content?.find?.((item) => item.type === 'text')?.text;
  return String(text || '上游调用失败');
}

function errorCode(message) {
  const text = String(message).toLowerCase();
  if (/(unauthor|forbidden|permission|scope|oauth|sign.?in|401|403)/.test(text)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/(not.?found|404)/.test(text)) {
    return 'OBJECT_NOT_FOUND';
  }
  return 'OBJECT_UPSTREAM_ERROR';
}

function upstreamError(result) {
  const message = errorMessage(result);
  return Object.assign(new Error(message), { code: errorCode(message) });
}

function parseJsonText(result) {
  const text = result?.content?.find?.((item) => item.type === 'text')?.text;
  if (typeof text !== 'string' || !text.trim()) {
    throw Object.assign(new Error('上游返回空内容'), { code: 'OBJECT_INVALID_RESPONSE' });
  }
  try {
    return JSON.parse(text);
  } catch {
    throw Object.assign(new Error('上游返回非 JSON 内容'), { code: 'OBJECT_INVALID_RESPONSE' });
  }
}

function readObject(result, label) {
  if (!result || result.isError) throw upstreamError(result);
  const data = result.structuredContent ?? parseJsonText(result);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw Object.assign(new Error(`${label} 返回的不是对象`), { code: 'OBJECT_INVALID_RESPONSE' });
  }
  return data;
}

function readBody(result) {
  if (!result || result.isError) throw upstreamError(result);
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = result.content?.find?.((item) => item.type === 'text')?.text;
  if (typeof text !== 'string') {
    throw Object.assign(new Error('邮件正文响应为空'), { code: 'OBJECT_INVALID_RESPONSE' });
  }
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function callTool(ctx, name, args) {
  try {
    return await ctx.mcp.call(name, args);
  } catch (err) {
    const message = err?.message || '上游调用失败';
    throw Object.assign(new Error(message), { code: errorCode(message) });
  }
}

async function readThread(threadId, ctx) {
  const result = await callTool(ctx, 'email_threads_get', { thread_id: threadId });
  return { type: 'email_thread', data: readObject(result, '邮件线程') };
}

async function readMessage(threadId, messageId, ctx) {
  const args = { thread_id: threadId, message_id: messageId };
  const meta = readObject(
    await callTool(ctx, 'email_threads_messages_get', args),
    '邮件消息'
  );
  const bodyResult = await callTool(ctx, 'email_threads_messages_body', args);
  return {
    type: 'email_message',
    data: { ...meta, body: readBody(bodyResult) },
    links: {
      thread: {
        ref: `${ADAPTER_ID}@email_thread=${threadId}`,
        text: '所属邮件线程'
      }
    }
  };
}

export async function resolve(address, _options, ctx) {
  const thread = THREAD_REF.exec(address);
  if (thread) return readThread(thread[1], ctx);
  const message = MESSAGE_REF.exec(address);
  if (message) return readMessage(message[1], message[2], ctx);
  throw invalidRef();
}
