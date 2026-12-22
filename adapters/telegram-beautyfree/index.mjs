const ADAPTER = 'telegram-beautyfree';
const ENGINE_ID = 'gateway.search:telegram-beautyfree';
const DIALOG_REF = /^dialog=([A-Za-z0-9_@.-]+)$/;
const MESSAGE_REF = /^message=([A-Za-z0-9_@.-]+):(\d+)$/;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 100;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function contentText(result) {
  const parts = result?.content;
  if (!Array.isArray(parts)) return '';
  const found = parts.find(
    (part) => part?.type === 'text' && typeof part.text === 'string',
  );
  return found?.text ?? '';
}

function throwUpstream(result) {
  const text = contentText(result);
  const auth = /auth|login|sign[\s-]?in|not signed|no account/i.test(text);
  throw fail(
    auth ? '需要已登录的 Telegram 会话' : 'Telegram 上游调用失败',
    auth ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR',
  );
}

function payloadOf(result) {
  if (result?.isError) throwUpstream(result);
  if (result?.structuredContent != null) return result.structuredContent;
  const text = contentText(result).trim();
  if (!text) throw fail('Telegram 上游未返回内容', 'UPSTREAM_FORMAT');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('Telegram 上游返回内容不是 JSON', 'UPSTREAM_FORMAT');
  }
}

function rowsOf(payload, key) {
  if (Array.isArray(payload)) return payload;
  const rows = payload?.[key] ?? payload?.items;
  if (!Array.isArray(rows)) {
    throw fail(`Telegram 上游响应缺少 ${key} 数组`, 'UPSTREAM_FORMAT');
  }
  return rows;
}

async function fetchRows(ctx, tool, args, key) {
  const result = await ctx.mcp.call(tool, args);
  return rowsOf(payloadOf(result), key);
}

function peersOf(row) {
  const values = [row?.peer, row?.id, row?.entity?.id, row?.chatId, row?.userId];
  const peers = values
    .filter(
      (value) =>
        (typeof value === 'string' && value.trim()) ||
        (typeof value === 'number' && Number.isFinite(value)),
    )
    .map((value) => String(value).trim());
  const username = row?.username ?? row?.entity?.username;
  if (typeof username === 'string' && username.trim()) {
    peers.push(`@${username.trim().replace(/^@/, '')}`);
  }
  return [...new Set(peers)];
}

function messageIdOf(row) {
  const id = Number(row?.id);
  return Number.isInteger(id) && id > 0 ? id : null;
}

async function findDialog(peer, ctx) {
  for (const archived of [false, true]) {
    const args = archived ? { limit: 100, archived: true } : { limit: 100 };
    const rows = await fetchRows(ctx, 'telegram_list_dialogs', args, 'dialogs');
    const row = rows.find((item) => peersOf(item).includes(peer));
    if (row) return row;
  }
  throw fail(
    '未找到该会话，可能不在最近 100 个会话或归档会话中',
    'OBJECT_NOT_FOUND',
  );
}

async function resolveDialog(peer, ctx) {
  const data = await findDialog(peer, ctx);
  return { type: 'dialog', data };
}

function singleMessageOf(payload, id) {
  if (Array.isArray(payload)) {
    return payload.find((item) => messageIdOf(item) === id) ?? null;
  }
  if (payload && typeof payload === 'object') {
    if (Array.isArray(payload.messages)) {
      const found = payload.messages.find((item) => messageIdOf(item) === id);
      if (found) return found;
    }
    if (messageIdOf(payload) === id) return payload;
  }
  return null;
}

async function fetchMessageDirect(peer, id, ctx) {
  // search_global 的结果常常不在会话最近 100 条里，退回到上游按 ID 精确读取
  const result = await ctx.mcp.call('telegram_get_message', {
    peer,
    ids: [id],
  });
  return singleMessageOf(payloadOf(result), id);
}

async function resolveMessage(peer, id, ctx) {
  let data = await fetchMessageDirect(peer, id, ctx).catch(() => null);
  if (!data) {
    const rows = await fetchRows(
      ctx,
      'telegram_list_messages',
      { peer, limit: 100 },
      'messages',
    );
    data = rows.find((item) => messageIdOf(item) === id) ?? null;
  }
  if (!data) {
    throw fail(
      '未在该会话最近 100 条消息中找到该消息',
      'OBJECT_NOT_FOUND',
    );
  }
  return {
    type: 'message',
    data,
    links: {
      dialog: {
        ref: `${ADAPTER}@dialog=${peer}`,
        text: '所属会话',
      },
    },
  };
}

export async function resolve(address, _options, ctx) {
  const text = String(address ?? '');
  const dialogMatch = DIALOG_REF.exec(text);
  if (dialogMatch) return resolveDialog(dialogMatch[1], ctx);

  const messageMatch = MESSAGE_REF.exec(text);
  if (messageMatch) {
    const id = Number(messageMatch[2]);
    if (!Number.isSafeInteger(id)) {
      throw fail('消息 ID 超出安全范围', 'OBJECT_INVALID_REF');
    }
    return resolveMessage(messageMatch[1], id, ctx);
  }

  throw fail('未知地址', 'OBJECT_INVALID_REF');
}

function elapsed(started) {
  return Math.max(0, Date.now() - started);
}

function limitOf(options) {
  const raw = options?.recallLimit;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return DEFAULT_LIMIT;
  return Math.min(MAX_LIMIT, Math.max(1, Math.floor(raw)));
}

function failureCategory(error) {
  if (error?.name === 'AbortError') return 'cancelled';
  if (error?.name === 'TimeoutError') return 'timeout';
  const code = String(error?.code ?? '');
  if (code.includes('TIMEOUT')) return 'timeout';
  if (code.includes('ABORT')) return 'cancelled';
  if (/auth|login|sign[\s-]?in|not signed|no account/i.test(String(error?.message ?? ''))) {
    return 'authentication';
  }
  return 'unknown';
}

function failureResult(category, started) {
  const message =
    category === 'authentication'
      ? '需要已登录的 Telegram 会话'
      : category === 'timeout'
        ? '上游调用超时'
        : category === 'cancelled'
          ? '搜索已取消'
          : 'Telegram 上游调用失败';
  return {
    ok: false,
    latencyMs: elapsed(started),
    error: { kind: 'api', category, message },
  };
}

function hitPeer(hit) {
  const value = hit?.peerId ?? hit?.peer ?? hit?.chatId ?? hit?.dialogId;
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function candidateFromHit(hit) {
  const id = messageIdOf(hit);
  const peer = hitPeer(hit);
  if (!id || !peer) return undefined;
  const text = typeof hit.text === 'string' ? hit.text.trim() : '';
  if (!text) return undefined;
  return { ref: `${ADAPTER}@message=${peer}:${id}`, text };
}

function displayFromHit(hit) {
  const text = typeof hit.text === 'string' ? hit.text.trim() : '';
  const firstLine = text.split(/\r?\n/).find((line) => line.trim()) ?? '';
  const title = firstLine.trim().slice(0, 80);
  const date = Number.isFinite(hit?.date)
    ? new Date(hit.date * 1000).toISOString().slice(0, 16).replace('T', ' ')
    : '';
  const content = [date, `会话 ${hitPeer(hit)}`, `#${messageIdOf(hit)}`]
    .filter(Boolean)
    .join(' · ');
  return {
    ...(title ? { title } : {}),
    ...(content ? { content } : {}),
  };
}

async function searchMessages(query, options, ctx) {
  const started = Date.now();
  const keyword = typeof query === 'string' ? query.trim() : '';
  if (!keyword) return { ok: true, results: [], latencyMs: elapsed(started) };
  if (!ctx?.mcp || typeof ctx.mcp.call !== 'function') {
    return failureResult('unavailable', started);
  }
  let payload;
  try {
    const result = await ctx.mcp.call('telegram_search_global', {
      query: keyword,
      limit: limitOf(options),
    });
    payload = payloadOf(result);
  } catch (error) {
    return failureResult(failureCategory(error), started);
  }
  if (!Array.isArray(payload)) {
    return failureResult('invalid_response', started);
  }
  const merged = new Map();
  for (const hit of payload) {
    const candidate = candidateFromHit(hit);
    if (!candidate) continue;
    const existing = merged.get(candidate.ref);
    if (existing) {
      // 同一条消息可能因命中片段不同返回多条，合并文本避免同一 ref 重复
      if (!existing.candidate.text.includes(candidate.text)) {
        existing.candidate.text = `${existing.candidate.text}\n${candidate.text}`;
      }
      continue;
    }
    merged.set(candidate.ref, { candidate, hit });
  }
  const results = [];
  const items = [];
  for (const { candidate, hit } of merged.values()) {
    results.push(candidate);
    items.push(displayFromHit(hit));
  }
  return {
    ok: true,
    results,
    latencyMs: elapsed(started),
    ...(items.length > 0 ? { display: { items } } : {}),
  };
}

function capabilities() {
  return [
    {
      category: 'social_media',
      requiresQuery: true,
      description: '在 Telegram 已加入的会话中全局搜索消息',
      aliases: ['Telegram 消息', 'TG 消息', 'telegram search'],
      examples: ['niri 配置'],
      recall: { mode: 'count', defaultLimit: DEFAULT_LIMIT, maxLimit: MAX_LIMIT },
    },
  ];
}

export const engine = {
  id: ENGINE_ID,
  group: 'gateway.search',
  name: ADAPTER,
  displayName: 'Telegram 消息（beautyfree MCP）',
  description: '通过 mcp-telegram 全局搜索 Telegram 已加入会话中的消息',
  runtime: { kind: 'search', search: searchMessages },
  capabilities,
};
