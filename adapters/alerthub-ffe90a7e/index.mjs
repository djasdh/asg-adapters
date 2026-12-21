const ALERT_RE = /^alert=([1-9]\d*)$/;
const CHANNEL_RE = /^channel=(.+)$/;
const LIST_KEYS = ['events', 'profiles', 'items', 'results', 'rows', 'data'];

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function isAuthMessage(text) {
  return /401|403|unauthor|forbidden|api.?key|credential|token|认证|凭据/i.test(text);
}

function contentText(result) {
  const parts = result?.content ?? [];
  const texts = parts.filter((part) => typeof part?.text === 'string').map((part) => part.text);
  return texts.join('\n').trim();
}

function decodePayload(result) {
  if (result?.structuredContent !== undefined) return result.structuredContent;
  const text = contentText(result);
  if (!text) fail('OBJECT_UPSTREAM_ERROR', '上游返回空响应');
  try {
    return JSON.parse(text);
  } catch {
    fail('OBJECT_UPSTREAM_ERROR', '上游返回无法解析的 JSON');
  }
}

function parsePayload(result) {
  if (!result?.isError) return decodePayload(result);
  const text = contentText(result) || '上游返回工具错误';
  if (isAuthMessage(text)) fail('OBJECT_AUTH_REQUIRED', `AlertHub 认证失败或缺少凭据: ${text}`);
  fail('OBJECT_UPSTREAM_ERROR', text);
}

async function callTool(source, args, signal, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(source, args, { signal });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    const text = String(err?.message ?? err);
    if (isAuthMessage(text)) fail('OBJECT_AUTH_REQUIRED', `AlertHub 认证失败或缺少凭据: ${text}`);
    fail('OBJECT_UPSTREAM_ERROR', `调用上游失败: ${text}`);
  }
  return parsePayload(result);
}

function findArray(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return null;
  for (const key of LIST_KEYS) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  return findArray(payload.data);
}

async function resolveAlert(index, signal, ctx) {
  const payload = await callTool('alerthub_ffe90a7e_recent_events', { limit: index }, signal, ctx);
  const events = findArray(payload);
  if (!events) fail('OBJECT_UPSTREAM_ERROR', '无法解析最近事件列表');
  if (index > events.length) fail('OBJECT_NOT_FOUND', `最近事件不足 ${index} 条`);
  return { type: 'alert', data: events[index - 1] };
}

async function resolveChannel(name, signal, ctx) {
  const payload = await callTool(
    'alerthub_ffe90a7e_profiles',
    { limit: 20, defaults: true },
    signal,
    ctx
  );
  const profiles = findArray(payload);
  if (!profiles) fail('OBJECT_UPSTREAM_ERROR', '无法解析 profile 列表');
  const profile = profiles.find((item) => item?.name === name);
  if (!profile) fail('OBJECT_NOT_FOUND', `未找到 profile: ${name}`);
  return { type: 'channel', data: profile };
}

function decodeChannel(encoded) {
  let name;
  try {
    name = decodeURIComponent(encoded);
  } catch {
    fail('OBJECT_INVALID_REF', 'channel 编码无效');
  }
  if (!name) fail('OBJECT_INVALID_REF', 'channel 名称不能为空');
  return name;
}

export async function resolve(address, options, ctx) {
  const text = String(address ?? '');
  const alertMatch = ALERT_RE.exec(text);
  if (alertMatch) {
    const index = Number(alertMatch[1]);
    if (index > 20) fail('OBJECT_INVALID_REF', 'alert 序号需在 1-20 之间');
    return resolveAlert(index, options?.signal, ctx);
  }
  const channelMatch = CHANNEL_RE.exec(text);
  if (!channelMatch) fail('OBJECT_INVALID_REF', '未知地址');
  return resolveChannel(decodeChannel(channelMatch[1]), options?.signal, ctx);
}
