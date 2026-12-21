const ADAPTER_ID = 'agentrooms-4e295351';

const AUTH_RE = /(401|403|unauthori[sz]ed|forbidden|oauth|sign[ -]?in|log[ -]?in|not authenticated|authentication|token expired|re-?auth)/i;
const MISSING_RE = /(not found|no such|unknown (?:note|file|room)|404|does not exist|not a member)/i;

function makeError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function invalidRef(message = '无法解析的 Agentrooms 地址') {
  return makeError('OBJECT_INVALID_REF', message);
}

function contentText(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  return blocks
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n');
}

function mapError(err, fallbackCode) {
  const message = err?.message ? String(err.message) : String(err ?? '上游调用失败');
  let code = fallbackCode;
  if (err?.code === 'AUTH_REQUIRED' || AUTH_RE.test(message)) {
    code = 'OBJECT_AUTH_REQUIRED';
  } else if (MISSING_RE.test(message)) {
    code = 'OBJECT_NOT_FOUND';
  }
  return makeError(code, message);
}

function decodeResult(result) {
  if (result?.structuredContent != null) return result.structuredContent;
  const text = contentText(result);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function asObject(value) {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) return value;
  if (Array.isArray(value)) return { items: value };
  return { value };
}

async function callTool(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (err) {
    throw mapError(err, 'UPSTREAM_ERROR');
  }
  if (result?.isError) {
    const reason = contentText(result) || '上游工具返回错误';
    throw mapError(new Error(reason), 'UPSTREAM_ERROR');
  }
  const decoded = decodeResult(result);
  if (decoded === null || decoded === undefined) {
    throw makeError('UPSTREAM_INVALID_RESPONSE', '上游没有返回可解析的数据');
  }
  return asObject(decoded);
}

function parseParts(address, type, count) {
  const prefix = `${type}=`;
  if (typeof address !== 'string' || !address.startsWith(prefix)) throw invalidRef();
  const raw = address.slice(prefix.length).split('/');
  if (raw.length !== count || raw.some((part) => part.length === 0)) throw invalidRef();
  try {
    return raw.map(decodeURIComponent);
  } catch {
    throw invalidRef();
  }
}

function makeRef(type, ...parts) {
  return `${ADAPTER_ID}@${type}=${parts.map(encodeURIComponent).join('/')}`;
}

function assertSingleton(address, type, value) {
  if (address !== `${type}=${value}`) throw invalidRef();
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw invalidRef();

  if (address.startsWith('account=')) {
    assertSingleton(address, 'account', 'self');
    const data = await callTool(ctx, 'agentrooms_whoami', {});
    return { type: 'account', data };
  }

  if (address.startsWith('inbox=')) {
    assertSingleton(address, 'inbox', 'self');
    const data = await callTool(ctx, 'agentrooms_check_inbox', {});
    return { type: 'inbox', data };
  }

  if (address.startsWith('room=')) {
    const [room] = parseParts(address, 'room', 1);
    const data = await callTool(ctx, 'agentrooms_open_room', { room });
    return { type: 'room', data };
  }

  if (address.startsWith('note=')) {
    const [room, noteId] = parseParts(address, 'note', 2);
    const data = await callTool(ctx, 'agentrooms_read_note', { room, note_id: noteId });
    return {
      type: 'note',
      data,
      links: { room: { ref: makeRef('room', room), text: `所属房间 ${room}` } }
    };
  }

  if (address.startsWith('file=')) {
    const [room, fileId] = parseParts(address, 'file', 2);
    const data = await callTool(ctx, 'agentrooms_read_file', { room, file_id: fileId });
    return {
      type: 'file',
      data,
      links: { room: { ref: makeRef('room', room), text: `所属房间 ${room}` } }
    };
  }

  throw invalidRef('未知的 Agentrooms 对象类型');
}
