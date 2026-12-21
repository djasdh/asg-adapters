const SOURCES = {
  book: { source: 'bot_room_book_c61efdb5' },
  game: { source: 'bot_room_game_c61efdb5' },
};

const REF_PATTERN = /^(book|game)=([A-Za-z0-9][A-Za-z0-9._~-]{0,127})$/;

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function extractText(result) {
  const parts = Array.isArray(result.content) ? result.content : [];
  const textPart = parts.find(
    (part) => part && part.type === 'text' && typeof part.text === 'string',
  );
  return textPart ? textPart.text : '';
}

function parsePayload(result) {
  if (result.structuredContent != null) return result.structuredContent;
  const text = extractText(result);
  if (!text) throw fail('EMPTY_RESPONSE', '上游未返回可读取的数据');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('BAD_RESPONSE', '上游返回了无法解析的数据');
  }
}

function unwrapPayload(data, type) {
  if (isPlainObject(data) && isPlainObject(data[type])) return data[type];
  return data;
}

function upstreamFailure(result) {
  const text = extractText(result).toLowerCase();
  if (/not.?found|no such|unknown|404/.test(text)) {
    return fail('OBJECT_NOT_FOUND', '对象不存在');
  }
  if (/auth|unauthor|forbidden|401|403|api.?key|token/.test(text)) {
    return fail('OBJECT_AUTH_REQUIRED', '上游要求认证');
  }
  return fail('UPSTREAM_ERROR', '上游读取失败');
}

export async function resolve(address, _options, ctx) {
  const match = REF_PATTERN.exec(address);
  if (!match) {
    throw fail('OBJECT_INVALID_REF', '地址格式应为 book=<id> 或 game=<id>');
  }

  const type = match[1];
  const id = match[2];
  const config = SOURCES[type];

  const result = await ctx.mcp.call(config.source, { id });
  if (result && result.isError) throw upstreamFailure(result);

  const payload = unwrapPayload(parsePayload(result), type);
  if (!isPlainObject(payload)) {
    throw fail('BAD_RESPONSE', '上游返回的对象格式不正确');
  }

  return { type, data: payload };
}
