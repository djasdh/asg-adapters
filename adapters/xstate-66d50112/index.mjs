const ADAPTER_ID = 'xstate-66d50112';
const NAME_PATTERN = /^(email|event|contact|file)=(.+)$/;

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function invalidRef(message) {
  return fail('OBJECT_INVALID_REF', message);
}

function str(value) {
  if (typeof value !== 'string') return '';
  return value.trim();
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function pick(object, names) {
  if (!isRecord(object)) return undefined;
  for (const name of names) {
    const value = str(object[name]);
    if (value) return value;
  }
  return undefined;
}

function oneLine(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim();
}

function composeText(parts) {
  return oneLine(parts.filter(Boolean).join(' | '));
}

function contentText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  const parts = [];
  for (const item of result.content) {
    if (isRecord(item) && typeof item.text === 'string') parts.push(item.text);
  }
  return parts.join(' ').trim();
}

function mapCode(code) {
  if (/token|auth|unauthor|forbidden|permission|scope/i.test(code)) return 'OBJECT_AUTH_REQUIRED';
  if (/not.?found|no such/i.test(code)) return 'OBJECT_NOT_FOUND';
  return 'OBJECT_UPSTREAM';
}

function upstreamFailure(result) {
  const text = contentText(result);
  let error;
  try {
    const parsed = JSON.parse(text);
    error = isRecord(parsed) ? parsed.error : undefined;
  } catch {
    error = undefined;
  }
  const code = pick(error, ['code']) || 'upstream_error';
  const message = pick(error, ['message']) || text || '上游调用失败';
  return fail(mapCode(code), message);
}

function parseJsonOrText(text) {
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function readResult(result) {
  if (result?.isError) throw upstreamFailure(result);
  if (!result) throw fail('OBJECT_UPSTREAM', '上游没有返回结果');
  if (result.structuredContent != null) return result.structuredContent;
  const text = contentText(result);
  if (!text) throw fail('OBJECT_UPSTREAM', '上游返回空响应');
  return parseJsonOrText(text);
}

function normalizeError(error) {
  if (error && typeof error.code === 'string') return error;
  return fail('OBJECT_UPSTREAM', error instanceof Error ? error.message : String(error));
}

async function callTool(ctx, name, args) {
  let result;
  try {
    result = await ctx.mcp.call(name, args);
  } catch (error) {
    throw normalizeError(error);
  }
  return readResult(result);
}

function makeRef(type, ...parts) {
  return `${ADAPTER_ID}@${type}=${parts.map(encodeURIComponent).join('/')}`;
}

function parseRef(address) {
  const text = typeof address === 'string' ? address : '';
  const match = NAME_PATTERN.exec(text);
  if (!match) throw invalidRef('地址格式不正确');
  let parts;
  try {
    parts = match[2].split('/').map(decodeURIComponent);
  } catch {
    throw invalidRef('地址编码不正确');
  }
  if (parts.some((part) => !part)) throw invalidRef('地址缺少标识');
  return { type: match[1], parts };
}

function assertPartCount(parts, count) {
  if (parts.length !== count) throw invalidRef('地址中的标识数量不正确');
}

async function readEmail(parts, ctx) {
  assertPartCount(parts, 2);
  const data = await callTool(ctx, 'email_get_thread', {
    mailboxId: parts[0],
    threadId: parts[1]
  });
  return { type: 'email', data };
}

async function readEvent(parts, ctx) {
  assertPartCount(parts, 2);
  const data = await callTool(ctx, 'calendar_get_event', {
    mailboxId: parts[0],
    eventId: parts[1]
  });
  return { type: 'event', data };
}

async function readContact(parts, ctx) {
  assertPartCount(parts, 1);
  const data = await callTool(ctx, 'audience_get_person', {
    personId: parts[0]
  });
  return { type: 'contact', data };
}

async function readFile(parts, ctx) {
  assertPartCount(parts, 1);
  const data = await callTool(ctx, 'storage_get_item', {
    itemId: parts[0]
  });
  return { type: 'file', data };
}

const RESOLVERS = {
  email: readEmail,
  event: readEvent,
  contact: readContact,
  file: readFile
};

export async function resolve(address, _options, ctx) {
  try {
    const parsed = parseRef(address);
    return await RESOLVERS[parsed.type](parsed.parts, ctx);
  } catch (error) {
    throw normalizeError(error);
  }
}

function pickArray(data, names) {
  if (Array.isArray(data)) return data;
  if (!isRecord(data)) return [];
  for (const name of names) {
    if (Array.isArray(data[name])) return data[name];
  }
  return [];
}

function mailboxOf(hit) {
  const direct = pick(hit, ['mailboxId']);
  if (direct) return direct;
  const mailbox = isRecord(hit) ? hit.mailbox : undefined;
  if (!isRecord(mailbox)) return undefined;
  return pick(mailbox, ['id', 'mailboxId']);
}

function emailHit(hit) {
  if (!isRecord(hit)) return null;
  const mailboxId = mailboxOf(hit);
  const threadId = pick(hit, ['threadId']) || pick(hit.thread, ['id', 'threadId']);
  if (!mailboxId || !threadId) return null;
  const title = pick(hit, ['subject', 'fileName', 'name']) || '邮件会话';
  const body = pick(hit, ['passage', 'snippet', 'preview']) || '';
  const meta = [pick(hit, ['from']), pick(hit, ['receivedAt'])].filter(Boolean).join(' · ');
  return {
    ref: makeRef('email', mailboxId, threadId),
    text: composeText([title, meta, body])
  };
}

function fileHit(hit) {
  if (!isRecord(hit)) return null;
  const id = pick(hit, ['itemId', 'fileId', 'id']);
  if (!id) return null;
  const title = pick(hit, ['name', 'fileName', 'title']) || '文件';
  const body = pick(hit, ['passage', 'snippet', 'preview']) || '';
  return {
    ref: makeRef('file', id),
    text: composeText([title, body])
  };
}

function contactHit(hit) {
  if (!isRecord(hit)) return null;
  const id = pick(hit, ['personId', 'id']);
  if (!id) return null;
  const label = pick(hit, ['name', 'displayName', 'email']) || '联系人';
  const email = pick(hit, ['email']);
  return {
    ref: makeRef('contact', id),
    text: oneLine([label, email].filter(Boolean).join(' · '))
  };
}

function mapHits(data, names, mapper, limit) {
  const output = [];
  for (const hit of pickArray(data, names)) {
    const item = mapper(hit);
    if (item) output.push(item);
    if (output.length >= limit) break;
  }
  return output;
}

async function oneSearch(ctx, source, query, limit) {
  const data = await callTool(ctx, source.tool, source.args(query, limit));
  return mapHits(data, source.names, source.mapper, limit);
}

const SEARCH_SOURCES = [
  {
    tool: 'email_search',
    names: ['results', 'items', 'hits', 'matches'],
    mapper: emailHit,
    args: (q, limit) => ({ q, limit })
  },
  {
    tool: 'storage_search',
    names: ['results', 'items', 'hits', 'matches'],
    mapper: fileHit,
    args: (q, limit) => ({ q, limit })
  },
  {
    tool: 'audience_suggest_contacts',
    names: ['results', 'items', 'contacts', 'people', 'suggestions'],
    mapper: contactHit,
    args: (q) => ({ q })
  }
];

function collectSettled(settled) {
  const results = [];
  let error = '';
  for (const item of settled) {
    if (item.status === 'fulfilled') {
      results.push(...item.value);
      continue;
    }
    if (!error) error = item.reason instanceof Error ? item.reason.message : String(item.reason);
  }
  return { results, error };
}

async function runSearch(ctx, query, limit) {
  const jobs = SEARCH_SOURCES.map((source) => oneSearch(ctx, source, query, limit));
  const settled = await Promise.allSettled(jobs);
  const { results, error } = collectSettled(settled);
  if (settled.every((item) => item.status === 'rejected')) {
    throw fail('OBJECT_UPSTREAM', error || '上游搜索失败');
  }
  return results;
}

function clampLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 1) return 10;
  return Math.min(50, Math.floor(number));
}

export const engine = {
  id: 'gateway.search:xstate',
  group: 'gateway.search',
  name: 'xstate',
  displayName: 'xstate 邮件、文件与联系人搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['上个月的发票', '续约合同的 PDF', '客户关于退款政策的邮件']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = typeof query === 'string' ? query.trim() : '';
        if (!q) throw fail('OBJECT_INVALID_ARGUMENT', '查询内容不能为空');
        const limit = clampLimit(options?.recallLimit);
        const results = await runSearch(ctx, q, limit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message }
        };
      }
    }
  }
};
