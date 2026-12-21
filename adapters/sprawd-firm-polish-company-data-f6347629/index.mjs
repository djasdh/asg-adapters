const TOOL_NAME = 'sprawdz_firme';
const COMPANY_REF = /^company=(\d{10})$/;

function fail(message, code, cause) {
  const err = new Error(message);
  err.code = code;
  if (cause) err.cause = cause;
  return err;
}

function isAuthError(code, message) {
  return /AUTH|UNAUTH|FORBIDDEN|401|403/i.test(code) ||
    /unauthori[sz]ed|forbidden|apify token|bearer|401|403/i.test(message);
}

function isNotFoundError(code, message) {
  return /NOT_FOUND|404/i.test(code) ||
    /not found|nie znaleziono|no company|404/i.test(message);
}

function mapUpstreamError(err) {
  const message = String(err?.message ?? err ?? '未知错误');
  const code = String(err?.code ?? '');
  if (isAuthError(code, message)) {
    return fail('需要有效的 Apify API 凭据', 'OBJECT_AUTH_REQUIRED', err);
  }
  if (isNotFoundError(code, message)) {
    return fail('未找到该公司', 'OBJECT_NOT_FOUND', err);
  }
  return fail(`上游读取失败: ${message.slice(0, 300)}`, 'OBJECT_UPSTREAM_ERROR', err);
}

function errorText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .map((part) => (part && typeof part.text === 'string' ? part.text : ''))
    .join(' ')
    .trim();
}

function parseContent(result) {
  const part = Array.isArray(result?.content)
    ? result.content.find((item) => item && item.type === 'text' && typeof item.text === 'string')
    : undefined;
  if (!part) {
    throw fail('上游响应不含可解析文本', 'OBJECT_UPSTREAM_ERROR');
  }
  try {
    return JSON.parse(part.text);
  } catch (cause) {
    throw fail('上游响应不是有效 JSON', 'OBJECT_UPSTREAM_ERROR', cause);
  }
}

function extractCompany(result) {
  if (!result || typeof result !== 'object') {
    throw fail('上游响应格式无效', 'OBJECT_UPSTREAM_ERROR');
  }
  if (result.isError) {
    throw mapUpstreamError(new Error(errorText(result) || 'MCP 工具返回错误'));
  }
  const data = result.structuredContent ?? parseContent(result);
  if (!data || typeof data !== 'object' || Array.isArray(data) || Object.keys(data).length === 0) {
    throw fail('上游未返回公司资料', 'OBJECT_NOT_FOUND');
  }
  return data;
}

export async function resolve(address, options, ctx) {
  const match = COMPANY_REF.exec(String(address ?? ''));
  if (!match) {
    throw fail('未知地址，应为 company=<10位NIP>', 'OBJECT_INVALID_REF');
  }

  let result;
  try {
    result = await ctx.mcp.call(TOOL_NAME, { nip: match[1] });
  } catch (err) {
    throw mapUpstreamError(err);
  }

  return { type: 'company', data: extractCompany(result) };
}
