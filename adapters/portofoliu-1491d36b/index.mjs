const ALERT_INBOX_REF = 'alert=inbox';
const PRICE_LOG_REF = 'price=log';
const PRICE_LOG_LIMIT = 25;

const KNOWN_CODES = new Set([
  'OBJECT_AUTH_REQUIRED',
  'OBJECT_NOT_FOUND',
  'UPSTREAM_BAD_RESPONSE',
  'UPSTREAM_ERROR',
]);

const AUTH_RE = /unauthor|invalid[_-]?token|missing.*token|401|403|forbidden|auth/i;
const NOT_FOUND_RE = /not found|no research note|does not exist|unknown note/i;

function errorWith(code, message) {
  return Object.assign(new Error(message), { code });
}

function asObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

function classify(message) {
  if (AUTH_RE.test(message)) return 'OBJECT_AUTH_REQUIRED';
  if (NOT_FOUND_RE.test(message)) return 'OBJECT_NOT_FOUND';
  return 'UPSTREAM_ERROR';
}

function normalizeError(error) {
  if (error && KNOWN_CODES.has(error.code)) return error;
  const message = error instanceof Error ? error.message : String(error);
  return errorWith(classify(message), message || '上游调用失败');
}

function textFrom(result) {
  if (!Array.isArray(result?.content)) return '';
  const item = result.content.find(
    (entry) => entry?.type === 'text' && typeof entry.text === 'string',
  );
  return item?.text ?? '';
}

function parseTextResult(text) {
  if (!text) throw errorWith('UPSTREAM_BAD_RESPONSE', '上游没有返回结构化内容');
  try {
    return JSON.parse(text);
  } catch {
    throw errorWith('UPSTREAM_BAD_RESPONSE', '上游文本内容不是 JSON');
  }
}

function readResult(result) {
  if (!result) throw errorWith('UPSTREAM_ERROR', '上游没有返回结果');
  if (result.isError) {
    const message = textFrom(result) || '上游工具调用失败';
    throw errorWith(classify(message), message);
  }
  if (result.structuredContent !== undefined) return result.structuredContent;
  return parseTextResult(textFrom(result));
}

async function callTool(ctx, source, args, signal) {
  try {
    const result =
      signal === undefined
        ? await ctx.mcp.call(source, args)
        : await ctx.mcp.call(source, args, { signal });
    return readResult(result);
  } catch (error) {
    throw normalizeError(error);
  }
}

function isNullableString(value) {
  return value === null || typeof value === 'string';
}

function hasMemberText(note) {
  const text = asObject(note.memberText);
  if (!text) return false;
  return [text.thesis, text.bullCase, text.bearCase].every(isNullableString);
}

function isResearchNote(note, id) {
  if (!note || note.id !== id || typeof note.company !== 'string') return false;
  return hasMemberText(note);
}

async function readNote(id, signal, ctx) {
  const data = await callTool(ctx, 'portofoliu_get_research_note', { id }, signal);
  const note = asObject(data);
  if (!isResearchNote(note, id)) {
    throw errorWith('UPSTREAM_BAD_RESPONSE', 'get_research_note 响应不符合 Schema');
  }
  return note;
}

function isBasePage(page) {
  return (
    typeof page.returned === 'number' &&
    typeof page.total === 'number' &&
    typeof page.truncated === 'boolean'
  );
}

function isRowPage(value) {
  const page = asObject(value);
  if (!page || !Array.isArray(page.rows)) return false;
  if (!isBasePage(page)) return false;
  return page.rows.every((row) => Number.isInteger(asObject(row)?.id));
}

async function readAlertInbox(signal, ctx) {
  const data = await callTool(ctx, 'portofoliu_list_alerts', {}, signal);
  const inbox = asObject(data);
  if (!inbox || !isRowPage(inbox.alerts) || !isRowPage(inbox.recentEvents)) {
    throw errorWith('UPSTREAM_BAD_RESPONSE', 'list_alerts 响应不符合 Schema');
  }
  return inbox;
}

async function readPriceLog(signal, ctx) {
  const data = await callTool(
    ctx,
    'portofoliu_list_price_log',
    { limit: PRICE_LOG_LIMIT },
    signal,
  );
  const page = asObject(data);
  if (!isRowPage(page)) {
    throw errorWith('UPSTREAM_BAD_RESPONSE', 'list_price_log 响应不符合 Schema');
  }
  return page;
}

function invalidRef() {
  return errorWith('OBJECT_INVALID_REF', '未知地址');
}

export async function resolve(address, options = {}, ctx) {
  const signal = options?.signal;
  if (typeof address !== 'string') throw invalidRef();

  const noteMatch = /^note=([1-9]\d*)$/.exec(address);
  if (noteMatch) {
    return { type: 'note', data: await readNote(Number(noteMatch[1]), signal, ctx) };
  }

  if (address === ALERT_INBOX_REF) {
    return { type: 'alert', data: await readAlertInbox(signal, ctx) };
  }

  if (address === PRICE_LOG_REF) {
    return { type: 'price', data: await readPriceLog(signal, ctx) };
  }

  throw invalidRef();
}
