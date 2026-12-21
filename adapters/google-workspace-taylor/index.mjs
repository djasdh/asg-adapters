const TOOL_DOC = 'gw_taylor_doc';
const TOOL_EMAIL = 'gw_taylor_email';
const TOOL_CALENDAR = 'gw_taylor_calendar';

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function resultErrorText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const item = content.find((part) => part?.type === 'text' && typeof part.text === 'string');
  const text = item?.text?.trim();
  return text ? text.slice(0, 500) : '上游工具返回错误';
}

function classify(message) {
  if (/oauth|auth|credential|login|token|unauthor|permission|forbidden|401|403/i.test(message)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/not found|404|does not exist|no such|not accessible/i.test(message)) {
    return 'OBJECT_NOT_FOUND';
  }
  return 'OBJECT_UPSTREAM_ERROR';
}

function assertOk(result) {
  if (result?.isError) {
    const message = resultErrorText(result);
    fail(classify(message), message);
  }
}

function resultText(result) {
  assertOk(result);
  const parts = Array.isArray(result?.content)
    ? result.content
        .filter((part) => part?.type === 'text' && typeof part.text === 'string')
        .map((part) => part.text)
    : [];
  if (parts.length > 0) return parts.join('\n');

  const structured = result?.structuredContent;
  if (typeof structured?.result === 'string') return structured.result;
  if (structured && typeof structured === 'object') return JSON.stringify(structured);
  fail('OBJECT_INVALID_RESPONSE', '上游未返回可读取内容');
}

function decodeAddress(address) {
  const raw = String(address ?? '');
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function parseRef(address) {
  const value = decodeAddress(address);
  const doc = /^document=([A-Za-z0-9_-]{10,200})$/.exec(value);
  if (doc) return { type: 'document', id: doc[1] };

  const mail = /^email=([0-9a-fA-F]{8,64})$/.exec(value);
  if (mail) return { type: 'email', id: mail[1] };

  const calendar = /^calendar=(primary|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})$/.exec(value);
  if (calendar) return { type: 'calendar', id: calendar[1] };

  fail('OBJECT_INVALID_REF', '未知或不支持的 Google Workspace 地址');
}

async function callText(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (err) {
    const message = err?.message || '上游调用失败';
    fail(classify(message), message);
  }
  return resultText(result);
}

export async function resolve(address, _options, ctx) {
  const { type, id } = parseRef(address);

  if (type === 'document') {
    const content = await callText(ctx, TOOL_DOC, { document_id: id });
    return { type, data: { id, content } };
  }

  if (type === 'email') {
    const content = await callText(ctx, TOOL_EMAIL, { message_id: id });
    return { type, data: { id, content } };
  }

  const content = await callText(ctx, TOOL_CALENDAR, { calendar_id: id });
  return { type, data: { id, content } };
}
