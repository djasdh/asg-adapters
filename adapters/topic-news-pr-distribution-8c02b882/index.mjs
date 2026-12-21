const TOOL_NAMES = {
  news: 'news',
  'pull-request': 'pull-request',
};

function invalidRef() {
  return Object.assign(
    new Error('未知地址，应为 news=<数字ID> 或 pull-request=<数字ID>'),
    { code: 'OBJECT_INVALID_REF' },
  );
}

function readAddress(address) {
  const match = /^(news|pull-request)=(\d+)$/.exec(address);
  if (!match) throw invalidRef();
  const id = Number(match[2]);
  if (!Number.isSafeInteger(id) || id <= 0) throw invalidRef();
  return { type: match[1], id };
}

function errorText(result) {
  const part = result?.content?.find?.((item) => item?.type === 'text');
  return part?.text || '上游工具调用失败';
}

function toolError(message) {
  let code;
  if (/401|403|unauthori[sz]ed|forbidden|login|token|凭据|登录/i.test(message)) {
    code = 'OBJECT_AUTH_REQUIRED';
  } else if (/404|not found|不存在/i.test(message)) {
    code = 'OBJECT_NOT_FOUND';
  }
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function parseText(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function payload(result) {
  if (result?.isError) throw toolError(errorText(result));
  if (result?.structuredContent != null) return result.structuredContent;
  const text = result?.content?.find?.((item) => item?.type === 'text')?.text;
  if (!text) throw new Error('上游未返回内容');
  const data = parseText(text);
  if (data === undefined) throw new Error('上游返回了无法解析的文本');
  return data;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function extractItem(data) {
  if (!isObject(data)) return null;
  const item = data.item ?? data;
  return isObject(item) ? item : null;
}

export async function resolve(address, options, ctx) {
  const { type, id } = readAddress(address);
  if (options?.signal?.aborted) throw new Error('请求已取消');
  const result = await ctx.mcp.call(TOOL_NAMES[type], { id });
  const item = extractItem(payload(result));
  if (!item) {
    throw Object.assign(new Error('上游未返回该对象'), { code: 'OBJECT_NOT_FOUND' });
  }
  return { type, data: item };
}
