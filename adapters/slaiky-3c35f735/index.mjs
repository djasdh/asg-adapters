const ADAPTER_ID = 'slaiky-3c35f735';
const CHANNEL_KEYS = ['channel', 'chat', 'channel_name', 'channelName'];
const AUTHOR_KEYS = ['author', 'user', 'sender', 'from'];
const TEXT_FIELDS = ['text', 'content', 'body', 'snippet', 'message', 'title'];

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function sid(value) {
  if (!isObject(value)) return '';
  const x = value.id ?? value._id ?? value.key ?? value.messageId ?? value.message_id;
  return x === undefined || x === null ? '' : String(x);
}

function encodePart(value) {
  return encodeURIComponent(String(value));
}

function decodePart(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw fail('地址中的百分号编码无效', 'OBJECT_INVALID_REF');
  }
}

function textOf(content) {
  if (!Array.isArray(content)) return '';
  return content
    .filter((x) => x?.type === 'text' && typeof x.text === 'string')
    .map((x) => x.text)
    .join('\n')
    .trim();
}

function authLike(message) {
  return /unauthor|oauth|login|sign[ -]?in|401|forbidden|403|not allowed|permission/i.test(message);
}

function parseResult(result) {
  if (result?.isError) {
    const message = textOf(result.content) || '上游工具返回错误';
    throw fail(message, authLike(message) ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR');
  }
  if (isObject(result?.structuredContent)) return result.structuredContent;
  const text = textOf(result?.content);
  if (!text) throw fail('上游返回空内容', 'UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function callTool(name, args, ctx) {
  const result = await ctx.mcp.call(name, args);
  return parseResult(result);
}

function extractList(data, keys) {
  if (Array.isArray(data)) return data;
  if (!isObject(data)) return [];
  for (const key of keys) {
    if (Array.isArray(data[key])) return data[key];
  }
  return [];
}

function nameOf(value) {
  if (typeof value === 'string') return value.trim();
  if (!isObject(value)) return '';
  const x = value.name ?? value.slug ?? value.title ?? value.id;
  return x === undefined || x === null ? '' : String(x).trim();
}

function channelOf(object) {
  if (!isObject(object)) return '';
  for (const key of CHANNEL_KEYS) {
    const name = nameOf(object[key]).replace(/^#/, '');
    if (name) return name;
  }
  return '';
}

function authorOf(object) {
  if (!isObject(object)) return '';
  for (const key of AUTHOR_KEYS) {
    const name = nameOf(object[key]).replace(/^@/, '');
    if (name) return name;
  }
  return '';
}

function textValue(value) {
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) {
    return value.map((x) => (typeof x === 'string' ? x : textValue(x?.text))).filter(Boolean).join(' ').trim();
  }
  if (isObject(value)) return textValue(value.text ?? value.content ?? value.plain_text);
  return '';
}

function firstText(object, keys) {
  for (const key of keys) {
    const value = textValue(object[key]);
    if (value) return value;
  }
  return '';
}

function channelKeys(channel) {
  return [channel.id, channel._id, channel.name, channel.slug, channel.title]
    .filter((x) => x !== undefined && x !== null && String(x).trim())
    .map((x) => String(x).replace(/^#/, '').toLowerCase());
}

function findChannel(channels, key) {
  const target = key.replace(/^#/, '').toLowerCase();
  const matches = channels.filter((x) => isObject(x) && channelKeys(x).includes(target));
  if (matches.length > 1) throw fail('匹配到多个同名频道，请改用频道 ID', 'OBJECT_AMBIGUOUS');
  if (matches.length === 1) return matches[0];
  throw fail(`未找到频道：${key}`, 'OBJECT_NOT_FOUND');
}

function threadParts(data) {
  if (Array.isArray(data)) return { root: null, replies: data, channel: '' };
  if (!isObject(data)) return { root: null, replies: [], channel: '' };
  let root = null;
  for (const key of ['message', 'post', 'parent']) {
    if (isObject(data[key])) {
      root = data[key];
      break;
    }
  }
  if (!root && sid(data)) root = data;
  return {
    root,
    replies: extractList(data, ['replies', 'comments', 'messages']),
    channel: channelOf(data)
  };
}

function chatLinks(channel) {
  const value = String(channel ?? '').replace(/^#/, '').trim();
  if (!value) return {};
  return { chat: { ref: `${ADAPTER_ID}@chat=${encodePart(value)}`, text: '所属频道' } };
}

async function resolveChat(rawKey, ctx) {
  const key = decodePart(rawKey).trim();
  if (!key) throw fail('频道名或频道 ID 不能为空', 'OBJECT_INVALID_REF');
  const data = await callTool('list_channels', {}, ctx);
  const channels = extractList(data, ['channels', 'items', 'results']);
  return { type: 'chat', data: findChannel(channels, key) };
}

async function resolvePost(rawId, ctx) {
  const id = decodePart(rawId).trim();
  if (!id) throw fail('消息 ID 不能为空', 'OBJECT_INVALID_REF');
  const data = await callTool('read_thread', { message_id: id }, ctx);
  const thread = threadParts(data);
  const post = [thread.root, ...thread.replies].find((x) => sid(x) === id);
  if (!post) throw fail(`未找到消息：${id}`, 'OBJECT_NOT_FOUND');
  return {
    type: 'post',
    data: post,
    links: chatLinks(channelOf(post) || thread.channel)
  };
}

async function resolveComment(rawThreadId, rawReplyId, ctx) {
  const threadId = decodePart(rawThreadId).trim();
  const replyId = decodePart(rawReplyId).trim();
  if (!threadId || !replyId) throw fail('主题消息 ID 和回复 ID 不能为空', 'OBJECT_INVALID_REF');
  const data = await callTool('read_thread', { message_id: threadId }, ctx);
  const thread = threadParts(data);
  const comment = thread.replies.find((x) => sid(x) === replyId);
  if (!comment) throw fail(`未找到回复：${replyId}`, 'OBJECT_NOT_FOUND');
  return {
    type: 'comment',
    data: comment,
    links: {
      post: { ref: `${ADAPTER_ID}@post=${encodePart(threadId)}`, text: '所属主题' },
      ...chatLinks(channelOf(comment) || thread.channel)
    }
  };
}

async function resolvePoll(rawId, ctx) {
  const id = decodePart(rawId).trim();
  if (!id) throw fail('投票 ID 不能为空', 'OBJECT_INVALID_REF');
  const data = await callTool('get_poll', { poll_id: id }, ctx);
  const poll = isObject(data) && isObject(data.poll) ? data.poll : data;
  if (!isObject(poll)) throw fail(`未找到投票：${id}`, 'OBJECT_NOT_FOUND');
  return { type: 'poll', data: poll };
}

async function resolveReminder(rawId, ctx) {
  const id = decodePart(rawId).trim();
  if (!id) throw fail('提醒 ID 不能为空', 'OBJECT_INVALID_REF');
  const data = await callTool('list_reminders', {}, ctx);
  const reminders = extractList(data, ['reminders', 'items', 'results']);
  const reminder = reminders.find((x) => sid(x) === id);
  if (!reminder) throw fail(`未找到提醒：${id}`, 'OBJECT_NOT_FOUND');
  return { type: 'reminder', data: reminder };
}

function mapError(error) {
  const message = error?.message || '上游读取失败';
  if (error?.code === 'OBJECT_AUTH_REQUIRED' || authLike(message)) {
    return fail(`Slaiky 授权失败或未登录：${message}`, 'OBJECT_AUTH_REQUIRED');
  }
  if (error?.code === 'UPSTREAM_ERROR' && /not[ _-]?found|404|不存在|no such/i.test(message)) {
    return fail(`对象不存在：${message}`, 'OBJECT_NOT_FOUND');
  }
  return fail(`读取 Slaiky 失败：${message}`, 'UPSTREAM_ERROR');
}

const ROUTES = [
  { re: /^chat=(.+)$/, run: (match, ctx) => resolveChat(match[1], ctx) },
  { re: /^post=(.+)$/, run: (match, ctx) => resolvePost(match[1], ctx) },
  { re: /^comment=([^:]+):([^:]+)$/, run: (match, ctx) => resolveComment(match[1], match[2], ctx) },
  { re: /^poll=(.+)$/, run: (match, ctx) => resolvePoll(match[1], ctx) },
  { re: /^reminder=(.+)$/, run: (match, ctx) => resolveReminder(match[1], ctx) }
];

export async function resolve(address, _options, ctx) {
  const route = ROUTES.find((item) => item.re.test(address));
  if (!route) throw fail('未知地址，请使用 chat、post、comment、poll 或 reminder 地址', 'OBJECT_INVALID_REF');
  const match = route.re.exec(address);
  try {
    return await route.run(match, ctx);
  } catch (error) {
    if (error?.code && error.code.startsWith('OBJECT_')) throw error;
    throw mapError(error);
  }
}

function recallLimit(options) {
  const n = Number(options?.recallLimit);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 20;
}

function toResult(row) {
  if (!isObject(row)) return null;
  const id = sid(row);
  if (!id) return null;
  const channel = channelOf(row);
  const author = authorOf(row);
  const body = firstText(row, TEXT_FIELDS) || `消息 ${id}`;
  const tags = [channel && `#${channel}`, author && `@${author}`].filter(Boolean).join(' ');
  const text = `${tags ? `[${tags}] ` : ''}${body}`.replace(/\s+/g, ' ').trim().slice(0, 1000);
  return { ref: `${ADAPTER_ID}@post=${encodePart(id)}`, text };
}

function searchError(started, message) {
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: { kind: 'api', message }
  };
}

export const engine = {
  id: 'gateway.search:slaiky-3c35f735',
  group: 'gateway.search',
  name: 'slaiky-3c35f735',
  displayName: 'Slaiky 消息搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['launch', 'in:#general from:@alice has:link']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = String(query ?? '').trim();
        if (!q) return searchError(started, '查询不能为空');
        const data = await callTool('search_messages', { query: q }, ctx);
        const rows = extractList(data, ['messages', 'results', 'items', 'hits']);
        const limit = recallLimit(options);
        const results = [];
        for (const row of rows) {
          if (results.length >= limit) break;
          const item = toResult(row);
          if (item) results.push(item);
        }
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return searchError(started, error?.message || '搜索失败');
      }
    }
  }
};
