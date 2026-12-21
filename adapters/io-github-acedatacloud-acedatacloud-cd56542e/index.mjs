const AUTH_PATTERN = /401|403|unauthorized|forbidden|invalid[ _-]?token|authentication|permission/i;
const NOT_FOUND_PATTERN = /404|not[ _-]?found|no such|does not exist/i;

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function resultText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join(' ')
    .trim();
}

function upstreamError(result) {
  const text = resultText(result) || '上游工具返回错误';
  if (AUTH_PATTERN.test(text)) fail('OBJECT_AUTH_REQUIRED', `需要有效的 AceDataCloud 凭据：${text}`);
  if (NOT_FOUND_PATTERN.test(text)) fail('OBJECT_NOT_FOUND', `对象不存在：${text}`);
  fail('UPSTREAM_ERROR', `上游读取失败：${text}`);
}

function parseContent(result) {
  const text = resultText(result);
  if (!text) fail('UPSTREAM_ERROR', '上游未返回可解析的数据');
  try {
    return JSON.parse(text);
  } catch {
    fail('UPSTREAM_ERROR', '上游返回的内容不是 JSON');
  }
}

function readObject(result) {
  if (result?.isError) upstreamError(result);
  const data = result?.structuredContent ?? parseContent(result);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    fail('UPSTREAM_ERROR', '上游返回的数据不是对象');
  }
  return data;
}

async function callTool(tool, args, ctx) {
  return ctx.mcp.call(tool, args, { signal: ctx.signal });
}

async function resolveService(key, ctx) {
  const data = readObject(await callTool('acedatacloud_get_service', { service_id: key }, ctx));
  return { type: 'api', data };
}

async function resolveUser(ctx) {
  const data = readObject(await callTool('acedatacloud_get_user_info', {}, ctx));
  return { type: 'user', data };
}

export async function resolve(address, _options, ctx) {
  if (address === 'user=me') return resolveUser(ctx);
  const api = /^api=([^=\s]+)$/.exec(address);
  if (api) return resolveService(api[1], ctx);
  fail('OBJECT_INVALID_REF', '未知或无效的对象地址');
}
