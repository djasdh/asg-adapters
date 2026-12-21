const INSTANCE = 'freepost_post';
const RESPONSE_CODE = 'UPSTREAM_INVALID_RESPONSE';

const POST_ADDRESS = /^post=([A-Za-z0-9][A-Za-z0-9._:-]{0,127})$/;
const AUTH_ERROR = /unauthor|authentic|forbidden|api[\s_-]?key|credential|invalid[\s_-]?token|missing[\s_-]?token|\b401\b|\b403\b|\bscope\b/i;
const NOT_FOUND_ERROR = /not[\s_-]?found|no such|does not exist|\b404\b|不存在/i;
const PARAM_ERROR = /invalid|required|missing|expected|must be|unsupported|unexpected|post[_-]?id|argument|parameter|schema|validation/i;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function textOf(result) {
  if (Array.isArray(result?.content)) {
    const text = result.content
      .map((item) => (typeof item?.text === 'string' ? item.text : ''))
      .filter(Boolean)
      .join('\n');
    if (text) return text;
  }
  if (result?.structuredContent !== undefined) {
    try {
      return JSON.stringify(result.structuredContent);
    } catch {
      return '';
    }
  }
  return '';
}

function mapToolError(text) {
  if (AUTH_ERROR.test(text)) {
    return fail('Freepost 需要有效的 API 密钥，且该密钥需具备读取帖子的权限', 'OBJECT_AUTH_REQUIRED');
  }
  if (NOT_FOUND_ERROR.test(text)) {
    return fail('未找到对应的 Freepost 帖子', 'OBJECT_NOT_FOUND');
  }
  return null;
}

function payloadOf(result) {
  const structured = result?.structuredContent;
  if (isRecord(structured)) return structured;

  const text = textOf(result);
  if (!text) {
    throw fail('Freepost 返回了空响应', RESPONSE_CODE);
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw fail('Freepost 返回内容不是有效的 JSON 帖子对象', RESPONSE_CODE);
  }
  if (!isRecord(parsed)) {
    throw fail('Freepost 返回内容不是帖子对象', RESPONSE_CODE);
  }
  return parsed;
}

function unwrapPost(payload, requestedId) {
  let post = payload;
  for (const key of ['data', 'result', 'post']) {
    if (isRecord(post[key])) post = post[key];
  }
  if (!isRecord(post)) {
    throw fail('Freepost 返回内容中没有帖子对象', RESPONSE_CODE);
  }

  const actualId = post.id ?? post.postId ?? post._id;
  if (actualId === undefined) {
    throw fail('Freepost 返回的帖子缺少标识字段', RESPONSE_CODE);
  }
  if (String(actualId) !== requestedId) {
    throw fail('Freepost 返回的帖子 ID 与请求不一致', RESPONSE_CODE);
  }
  return post;
}

async function invoke(ctx, args) {
  try {
    return await ctx.mcp.call(INSTANCE, args);
  } catch (error) {
    return {
      isError: true,
      content: [{ type: 'text', text: String(error?.message ?? error) }]
    };
  }
}

async function fetchPost(ctx, id) {
  const attempts = [{ postId: id }, { id }];
  let lastText = '未知错误';

  for (const args of attempts) {
    const result = await invoke(ctx, args);
    if (!result?.isError) {
      return unwrapPost(payloadOf(result), id);
    }

    lastText = textOf(result) || '上游未返回错误详情';
    const mapped = mapToolError(lastText);
    if (mapped) throw mapped;
    if (!PARAM_ERROR.test(lastText)) break;
  }

  throw fail(`读取 Freepost 帖子失败：${lastText.slice(0, 300)}`, 'UPSTREAM_ERROR');
}

export async function resolve(address, _options, ctx) {
  const match = POST_ADDRESS.exec(address);
  if (!match) {
    throw fail('未知地址，应为 post=<帖子 ID>', 'OBJECT_INVALID_REF');
  }
  const post = await fetchPost(ctx, match[1]);
  return { type: 'post', data: post };
}
