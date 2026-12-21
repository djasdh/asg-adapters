const ADAPTER = 'telegram-beautyfree';
const DIALOG_REF = /^dialog=([A-Za-z0-9_@.-]+)$/;
const MESSAGE_REF = /^message=([A-Za-z0-9_@.-]+):(\d+)$/;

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

async function resolveMessage(peer, id, ctx) {
  const rows = await fetchRows(
    ctx,
    'telegram_list_messages',
    { peer, limit: 100 },
    'messages',
  );
  const data = rows.find((item) => messageIdOf(item) === id);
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
