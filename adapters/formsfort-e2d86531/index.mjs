const SOURCE = 'formsfort_get_form_status';

function fail(code, message) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function errorText(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  const text = parts.map((c) => c?.text).filter(Boolean).join(' ').trim();
  return text || '上游未返回错误详情';
}

function upstreamError(result) {
  const text = errorText(result);
  if (/not\s*found|no such|unknown slug|invalid slug/i.test(text)) {
    return fail('OBJECT_NOT_FOUND', `未找到该 FormsFort 表单：${text}`);
  }
  if (/unauthor|forbidden|auth|token|credential/i.test(text)) {
    return fail('OBJECT_AUTH_REQUIRED', `FormsFort 拒绝访问：${text}`);
  }
  return fail(undefined, `FormsFort 读取失败：${text}`);
}

function parseData(result) {
  if (result?.structuredContent != null) return result.structuredContent;
  const text = Array.isArray(result?.content)
    ? result.content.find((c) => c?.type === 'text')?.text
    : undefined;
  if (!text) throw fail(undefined, 'FormsFort 返回空响应');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw fail(undefined, '无法解析 FormsFort 响应');
  }
  if (!data || typeof data !== 'object') throw fail(undefined, 'FormsFort 响应格式异常');
  return data;
}

export async function resolve(address, _options, ctx) {
  const match = /^form=(ff_[A-Za-z0-9]+)$/.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', 'FormsFort 表单地址应为 form=ff_<公开 slug>');
  const result = await ctx.mcp.call(SOURCE, { slug: match[1] });
  if (!result || result.isError) throw upstreamError(result);
  return { type: 'form', data: parseData(result) };
}
