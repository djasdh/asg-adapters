const ADAPTER_ID = 'syncdate-7effff22';
const EVENT_REF = /^event=([A-Za-z0-9._~%:-]{1,512})$/;
const EVENT_TOOL = 'get_event';

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function eventIdFrom(address) {
  const match = EVENT_REF.exec(String(address ?? ''));
  if (!match) throw fail('地址必须是 event=<eventId>', 'OBJECT_INVALID_REF');
  let id;
  try {
    id = decodeURIComponent(match[1]);
  } catch {
    throw fail('事件标识的百分号编码无效', 'OBJECT_INVALID_REF');
  }
  if (!id || /[\s\u0000-\u001f]/.test(id)) {
    throw fail('事件标识为空或包含空白字符', 'OBJECT_INVALID_REF');
  }
  return id;
}

function upstreamMessage(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join(' ')
    .trim();
}

function upstreamError(result) {
  const message = upstreamMessage(result) || 'SYNCDATE 读取事件失败';
  if (/oauth|unauthori[sz]ed|sign[ -]?in|authenticat|授权|登录/i.test(message)) {
    return fail(message, 'OBJECT_AUTH_REQUIRED');
  }
  if (/not[ -]?found|404|不存在/i.test(message)) {
    return fail(message, 'OBJECT_NOT_FOUND');
  }
  return fail(message);
}

function responseData(result) {
  if (result?.isError) throw upstreamError(result);
  if (result?.structuredContent != null) return result.structuredContent;
  const text = upstreamMessage(result);
  if (!text) throw fail('SYNCDATE 返回了空响应');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('SYNCDATE 返回的内容不是有效 JSON');
  }
}

function validateEvent(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw fail('SYNCDATE 返回的事件格式无效');
  }
  const event = data.event && typeof data.event === 'object' && !Array.isArray(data.event)
    ? data.event
    : data;
  if (typeof event.id !== 'string' || event.id.trim() === '') {
    throw fail('SYNCDATE 返回的事件缺少有效 id');
  }
  return event;
}

export async function resolve(address, { signal } = {}, ctx) {
  const eventId = eventIdFrom(address);
  const call = { eventId };
  if (signal) call.signal = signal;
  const result = await ctx.mcp.call(EVENT_TOOL, call);
  const event = validateEvent(responseData(result));
  return { type: 'event', data: event };
}
