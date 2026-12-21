const SOURCES = {
  event: 'cth_event_get',
  venue: 'cth_venue_get',
  contact: 'cth_contact_get',
};

const REF = /^(event|venue|contact)=(.+)$/;

function fail(message, code) {
  throw Object.assign(new Error(message), code ? { code } : {});
}

function payload(result) {
  if (result?.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = result?.content?.find?.((part) => part.type === 'text')?.text
    ?? result?.content?.[0]?.text;
  if (typeof text !== 'string' || text.trim() === '') fail('上游返回空内容');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function errorMessage(result) {
  const value = result?.structuredContent ?? result?.content?.[0]?.text ?? '';
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function upstreamError(result) {
  const message = errorMessage(result);
  if (/not[\s_-]*found|404|no such|不存在|未找到/i.test(message)) {
    return Object.assign(new Error('上游对象不存在'), { code: 'OBJECT_NOT_FOUND' });
  }
  if (/auth|unauthor|forbidden|401|403|sign[\s_-]*in|login/i.test(message)) {
    return Object.assign(new Error('上游需要登录或授权'), { code: 'OBJECT_AUTH_REQUIRED' });
  }
  return new Error(`上游读取失败：${message.slice(0, 200)}`);
}

function unwrap(value, type) {
  let data = value;
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    if (Array.isArray(data.data)) {
      data = data.data[0];
    } else if (data.data && typeof data.data === 'object') {
      data = data.data[type] ?? data.data.item ?? data.data.result ?? data.data;
    }
    for (const key of [type, 'item', 'result', 'record']) {
      if (data && typeof data === 'object' && !Array.isArray(data) && data[key] && typeof data[key] === 'object') {
        data = data[key];
        break;
      }
    }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    fail('上游对象不存在', 'OBJECT_NOT_FOUND');
  }
  return data;
}

async function resolve(address, _context, ctx) {
  const match = REF.exec(address);
  if (!match) fail('未知地址', 'OBJECT_INVALID_REF');
  const [, type, rawId] = match;
  const id = /^\d+$/.test(rawId) ? Number(rawId) : rawId;
  const result = await ctx.mcp.call(SOURCES[type], { id });
  if (result?.isError) throw upstreamError(result);
  return { type, data: unwrap(payload(result), type) };
}

export { resolve };
