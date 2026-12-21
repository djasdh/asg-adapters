const ADDRESS_RE = /^(?:com-hyperping-hyperping-5df2cda4@)?project=current$/;
const SOURCE = 'hyperping_project_status';

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function isAuthFailure(text) {
  return /unauthori[sz]ed|forbidden|401|403|auth(?:entication|orization)?|token|credential/i.test(text);
}

function readErrorText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content.map((part) => typeof part?.text === 'string' ? part.text : '').join('\n');
  return text || String(result?.structuredContent?.message ?? '');
}

function readPayload(result) {
  if (result?.isError) {
    const text = readErrorText(result);
    if (isAuthFailure(text)) {
      throw fail('读取 Hyperping 项目状态需要有效的项目凭据', 'OBJECT_AUTH_REQUIRED');
    }
    throw fail('Hyperping 返回了工具错误', 'OBJECT_READ_FAILED');
  }

  let data = result?.structuredContent;
  if (data == null) {
    const text = readErrorText(result).trim();
    if (!text) throw fail('Hyperping 返回了空响应', 'OBJECT_INVALID_RESPONSE');
    try {
      data = JSON.parse(text);
    } catch {
      throw fail('Hyperping 响应不是有效的 JSON', 'OBJECT_INVALID_RESPONSE');
    }
  }

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw fail('Hyperping 响应不是状态对象', 'OBJECT_INVALID_RESPONSE');
  }
  return data;
}

function assertCounts(data) {
  for (const key of ['up', 'down', 'paused']) {
    if (!Number.isInteger(data[key]) || data[key] < 0) {
      throw fail(`Hyperping 响应缺少有效的 ${key} 计数`, 'OBJECT_INVALID_RESPONSE');
    }
  }
}

export async function resolve(address, _request, ctx) {
  if (typeof address !== 'string' || !ADDRESS_RE.test(address)) {
    throw fail('未知的 Hyperping 项目地址', 'OBJECT_INVALID_REF');
  }

  let result;
  try {
    result = await ctx.mcp.call(SOURCE, {});
  } catch (error) {
    const text = String(error?.message ?? error);
    if (isAuthFailure(text)) {
      throw fail('读取 Hyperping 项目状态需要有效的项目凭据', 'OBJECT_AUTH_REQUIRED');
    }
    throw fail('调用 Hyperping 项目状态工具失败', 'OBJECT_READ_FAILED');
  }

  const data = readPayload(result);
  assertCounts(data);
  return { type: 'project', data };
}
