const ADAPTER_ID = 'telegram-public-channel-messages-5a02b814';
const SOURCE = 'telegram_public_channel_extract_5a02b814';
const USERNAME_RE = /^[A-Za-z0-9_]{1,64}$/;
const ROW_KEYS = ['messages', 'posts', 'items', 'records', 'results', 'entries', 'data', 'result', 'channel'];

function fail(message, code = 'OBJECT_INVALID_REF') {
  return Object.assign(new Error(message), { code });
}

function parseUsername(value) {
  if (!USERNAME_RE.test(value)) {
    throw fail(`无效的 Telegram 频道用户名：${value}`);
  }
  return value;
}

function errorText(response) {
  const content = Array.isArray(response?.content) ? response.content : [];
  const text = content
    .map((item) => (item && typeof item.text === 'string' ? item.text : ''))
    .filter(Boolean)
    .join('\n')
    .trim();
  return text.slice(0, 500);
}

function upstreamError(response) {
  const detail = errorText(response) || '上游工具返回错误';
  let code = 'UPSTREAM_ERROR';
  if (/(429|too many|rate limit|quota|limit exceeded)/i.test(detail)) {
    code = 'UPSTREAM_RATE_LIMITED';
  } else if (/(not found|invalid|no public|private|no messages|unresolvable)/i.test(detail)) {
    code = 'OBJECT_NOT_FOUND';
  }
  return fail(detail, code);
}

function parseText(text) {
  try {
    return JSON.parse(text);
  } catch {
    // 继续尝试截取文本中的 JSON 片段。
  }
  const starts = ['{', '[']
    .map((char) => text.indexOf(char))
    .filter((index) => index >= 0);
  if (starts.length === 0) {
    throw fail('上游文本内容不是 JSON', 'UPSTREAM_INVALID_RESPONSE');
  }
  const start = Math.min(...starts);
  const end = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'));
  if (end <= start) {
    throw fail('上游文本中未找到完整 JSON', 'UPSTREAM_INVALID_RESPONSE');
  }
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    throw fail('上游 JSON 解析失败', 'UPSTREAM_INVALID_RESPONSE');
  }
}

function readPayload(response) {
  if (response.structuredContent !== undefined && response.structuredContent !== null) {
    return response.structuredContent;
  }
  const content = Array.isArray(response.content) ? response.content : [];
  const text = content
    .map((item) => (item && typeof item.text === 'string' ? item.text : ''))
    .filter(Boolean)
    .join('\n')
    .trim();
  if (!text) {
    throw fail('上游未返回可解析内容', 'UPSTREAM_INVALID_RESPONSE');
  }
  return parseText(text);
}

function findRows(value, depth = 0) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object' || depth > 3) return null;
  for (const key of ROW_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
    const found = findRows(value[key], depth + 1);
    if (found) return found;
  }
  return null;
}

function infoOf(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const keys = ['channelInfo', 'channel_info', 'profile', 'meta', 'metadata', 'info'];
  for (const key of keys) {
    const value = payload[key];
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  }
  return null;
}

function pickMessages(rows) {
  const messages = rows.filter((row) => row && typeof row === 'object' && !Array.isArray(row));
  if (rows.length > 0 && messages.length === 0) {
    throw fail('上游消息不是对象数组', 'UPSTREAM_INVALID_RESPONSE');
  }
  return messages;
}

async function callChannel(channel, ctx) {
  let response;
  try {
    response = await ctx.mcp.call(SOURCE, { channel: `@${channel}` });
  } catch (error) {
    throw fail(`上游调用失败：${error?.message ?? '未知错误'}`, 'UPSTREAM_UNAVAILABLE');
  }
  if (!response || response.isError) throw upstreamError(response);
  return readPayload(response);
}

export async function resolve(address, _options, ctx) {
  const match = /^channel=([^:]+)$/.exec(address);
  if (!match) {
    throw fail(`未知地址：${address}`);
  }
  const channel = parseUsername(match[1]);
  const payload = await callChannel(channel, ctx);
  const rows = findRows(payload);
  if (!rows) {
    throw fail('上游响应中未找到消息数组', 'UPSTREAM_INVALID_RESPONSE');
  }
  const data = {
    channel: `@${channel}`,
    messages: pickMessages(rows)
  };
  const info = infoOf(payload);
  if (info) data.info = info;
  return { type: 'channel', data };
}
