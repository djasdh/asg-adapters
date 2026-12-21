const ADAPTER_ID = 'cymosoft-a0d1a6c0';
const TOOL = 'get_profile';
const REF_PATTERN = /^profile=(en|ja)$/;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function firstText(result) {
  if (!Array.isArray(result?.content)) return '';
  const part = result.content.find((item) => item?.type === 'text' && typeof item.text === 'string');
  return part ? part.text : '';
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasKeys(value) {
  return Object.keys(value).length > 0;
}

function parseJsonObject(text) {
  try {
    const parsed = JSON.parse(text);
    return isObject(parsed) && hasKeys(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function mapUpstreamError(message) {
  const detail = String(message || '').trim();
  if (/unauthori[sz]ed|forbidden|credential|api[ _-]?key|token|401|403|认证|未授权|登录/i.test(detail)) {
    return fail('OBJECT_AUTH_REQUIRED', `上游要求认证${detail ? `：${detail}` : ''}`);
  }
  if (/not found|not exist|missing|404|不存在|未找到/i.test(detail)) {
    return fail('OBJECT_NOT_FOUND', `上游未找到简介${detail ? `：${detail}` : ''}`);
  }
  return fail('OBJECT_UPSTREAM_ERROR', `上游读取失败${detail ? `：${detail}` : ''}`);
}

function extractData(result) {
  const structured = result?.structuredContent;
  if (isObject(structured) && hasKeys(structured)) return structured;

  const text = firstText(result).trim();
  if (!text) throw fail('OBJECT_UPSTREAM_ERROR', '上游未返回可用数据');

  const parsed = parseJsonObject(text);
  return parsed ?? { text };
}

export async function resolve(address, { signal } = {}, ctx) {
  const match = REF_PATTERN.exec(address);
  if (!match) {
    throw fail('OBJECT_INVALID_REF', '未知地址；请使用 profile=en 或 profile=ja');
  }

  let result;
  try {
    result = await ctx.mcp.call(TOOL, { lang: match[1] }, { signal });
  } catch (error) {
    throw mapUpstreamError(error?.message);
  }

  if (result?.isError) throw mapUpstreamError(firstText(result));
  return { type: 'profile', data: extractData(result) };
}
