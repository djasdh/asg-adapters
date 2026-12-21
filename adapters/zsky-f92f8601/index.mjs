const ADAPTER = 'zsky-f92f8601';

const AUTH_PATTERN = /unauthor|not authenticated|authentication required|sign[\s-]?in|log[\s-]?in|oauth/i;

const OBJECTS = {
  service: { tool: 'zsky_about', auth: false },
  usage: { tool: 'zsky_usage', auth: true },
};

function failure(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function textOf(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function objectOrText(text) {
  if (!text) throw failure('上游响应没有可解析的数据', 'OBJECT_INVALID_RESPONSE');
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch {
    // 上游可能只返回说明文本，此时按文本对象保存。
  }
  return { text };
}

function normalize(result) {
  const structured = result.structuredContent;
  if (structured && typeof structured === 'object' && !Array.isArray(structured)) {
    return structured;
  }
  return objectOrText(textOf(result));
}

function upstreamFailure(result, spec) {
  const message = textOf(result) || '上游工具返回错误';
  if (spec.auth && AUTH_PATTERN.test(message)) {
    return failure(`需要登录或授权 ZSky 账户：${message}`, 'OBJECT_AUTH_REQUIRED');
  }
  return failure(`ZSky 上游读取失败：${message}`, 'OBJECT_UPSTREAM_ERROR');
}

function thrownFailure(error, spec) {
  const message = String(error && error.message ? error.message : error);
  if (error && error.code === 'OBJECT_AUTH_REQUIRED') return error;
  if (spec.auth && AUTH_PATTERN.test(message)) {
    return failure(`需要登录或授权 ZSky 账户：${message}`, 'OBJECT_AUTH_REQUIRED');
  }
  return failure(`ZSky 上游调用失败：${message}`, 'OBJECT_UPSTREAM_ERROR');
}

async function readObject(ctx, spec) {
  let result;
  try {
    result = await ctx.mcp.call(spec.tool, {});
  } catch (error) {
    throw thrownFailure(error, spec);
  }
  if (!result) throw failure('ZSky 上游没有返回结果', 'OBJECT_UPSTREAM_ERROR');
  if (result.isError) throw upstreamFailure(result, spec);
  return normalize(result);
}

export async function resolve(address, _options, ctx) {
  const match = /^(service|usage)=current$/.exec(address);
  if (!match) {
    throw failure(`未知地址：${ADAPTER}@${address}`, 'OBJECT_INVALID_REF');
  }
  const type = match[1];
  return { type, data: await readObject(ctx, OBJECTS[type]) };
}
