const ADAPTER_ID = 'depesh-86d1217d';
const MSG_ID = /^msg_\w+$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function codedError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function invalidRef(message = '未知或格式错误的 depesh 地址') {
  return codedError(message, 'OBJECT_INVALID_REF');
}

function textContent(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter(part => part?.type === 'text' && typeof part.text === 'string')
    .map(part => part.text)
    .join('\n');
}

function imageContent(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter(part => part?.type === 'image' && typeof part.data === 'string')
    .map(part => ({
      mimeType: typeof part.mimeType === 'string' ? part.mimeType : 'application/octet-stream',
      data: part.data,
    }));
}

function classifyUpstream(message) {
  if (/401|unauthor|authenticat|oauth|bearer|token|sign.?in|login|disconnected/i.test(message))
    return 'OBJECT_AUTH_REQUIRED';
  if (/not found|does not exist|no such|not visible|invalid.*id|expired/i.test(message))
    return 'OBJECT_NOT_FOUND';
  return 'OBJECT_UPSTREAM_ERROR';
}

async function callUpstream(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  }
  catch (error) {
    const message = error?.message || 'depesh 上游调用失败';
    throw codedError(message, classifyUpstream(message));
  }
  if (result?.isError) {
    const message = textContent(result).replace(/^depesh:\s*/i, '').trim() || 'depesh 上游工具返回错误';
    throw codedError(message, classifyUpstream(message));
  }
  return result;
}

async function callText(ctx, tool, args) {
  return textContent(await callUpstream(ctx, tool, args));
}

function lineAt(text, index) {
  const start = text.lastIndexOf('\n', index - 1) + 1;
  const end = text.indexOf('\n', index);
  return text.slice(start, end === -1 ? undefined : end).trim();
}

function inboxItems(text) {
  const items = [];
  const seen = new Set();
  const pattern = /msg_\w+/g;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    const id = match[0];
    if (seen.has(id))
      continue;
    seen.add(id);
    const label = lineAt(text, match.index).replace(/\s+/g, ' ').slice(0, 500);
    items.push({ ref: `${ADAPTER_ID}@message=${id}`, text: label });
  }
  return items;
}

async function readInbox(address, ctx) {
  const match = /^(open|unread|done|all)$/.exec(address);
  if (!match)
    throw invalidRef('depesh 收件箱地址必须是 inbox=<open|unread|done|all>');
  const status = match[1];
  const text = await callText(ctx, 'list_inbox', { status, limit: 100 });
  return { type: 'inbox', data: { status, items: inboxItems(text) } };
}

async function readMessage(address, ctx) {
  const match = /^message=(msg_\w+)$/.exec(address);
  if (!match || !MSG_ID.test(match[1]))
    throw invalidRef('depesh 消息地址必须是 message=<msg_id>');
  const id = match[1];
  const text = await callText(ctx, 'read_message', { id, include_thread: false });
  if (!text.includes(id))
    throw codedError('depesh read_message 响应中未找到请求的消息 ID', 'OBJECT_PARSE_ERROR');
  return { type: 'message', data: { id, text } };
}

function decodeComponent(value, description) {
  try {
    return decodeURIComponent(value);
  }
  catch {
    throw invalidRef(`depesh ${description}不是有效的 URL 编码`);
  }
}

function lineForEmail(text, email) {
  const target = email.toLowerCase();
  const pattern = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
  for (const line of text.split(/\r?\n/)) {
    const found = line.match(pattern) || [];
    if (found.some(item => item.toLowerCase() === target))
      return line.trim();
  }
  return null;
}

async function readContact(address, ctx) {
  const match = /^contact=(.+)$/.exec(address);
  if (!match)
    throw invalidRef('depesh 联系人地址必须是 contact=<url_encoded_email>');
  const email = decodeComponent(match[1], '联系人邮箱');
  if (!EMAIL.test(email))
    throw invalidRef('depesh 联系人地址中的邮箱格式无效');
  const text = await callText(ctx, 'list_contacts', {});
  const line = lineForEmail(text, email);
  if (!line)
    throw codedError(`未在 depesh 联系人列表中找到邮箱 ${email}`, 'OBJECT_NOT_FOUND');
  return { type: 'contact', data: { email, text: line } };
}

async function readFile(address, ctx) {
  const match = /^file=(msg_\w+)\/(.+)$/.exec(address);
  if (!match)
    throw invalidRef('depesh 附件地址必须是 file=<msg_id>/<url_encoded_path>');
  const messageId = match[1];
  const path = decodeComponent(match[2], '附件路径');
  if (!path || path.includes('\0'))
    throw invalidRef('depesh 附件路径无效');
  const result = await callUpstream(ctx, 'read_file', { message_id: messageId, path });
  const text = textContent(result);
  const images = imageContent(result);
  if (!text && images.length === 0)
    throw codedError('depesh read_file 响应中没有文本或图片内容', 'OBJECT_PARSE_ERROR');
  const data = { messageId, path, text };
  if (images.length)
    data.images = images;
  return {
    type: 'file',
    data,
    links: {
      message: { ref: `${ADAPTER_ID}@message=${messageId}`, text: messageId },
    },
  };
}

export async function resolve(address, { signal, version }, ctx) {
  if (signal?.aborted)
    throw signal.reason ?? codedError('depesh 读取已取消', 'OBJECT_ABORTED');
  if (typeof address !== 'string')
    throw invalidRef();
  const split = address.indexOf('=');
  if (split <= 0)
    throw invalidRef();
  const kind = address.slice(0, split);
  const rest = address.slice(split + 1);
  switch (kind) {
    case 'inbox':
      return readInbox(rest, ctx);
    case 'message':
      return readMessage(rest, ctx);
    case 'contact':
      return readContact(rest, ctx);
    case 'file':
      return readFile(rest, ctx);
    default:
      throw invalidRef(`不支持的 depesh 对象类型：${kind}`);
  }
}
