const ROUTES = Object.freeze({
  'balance=current': Object.freeze({ type: 'balance', tool: 'get_balance' }),
  'runs=all': Object.freeze({ type: 'runs', tool: 'list_runs' }),
  'schedules=all': Object.freeze({ type: 'schedules', tool: 'list_schedules' }),
});

const AUTH_PATTERN = /oauth|unauthori[sz]ed|forbidden|authentication|credential|invalid[ _-]?(?:api[ _-]?)?(?:key|token)|missing[ _-]?(?:api[ _-]?)?(?:key|token)|\b401\b|\b403\b/i;

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function contentText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter((part) => part && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function detail(text) {
  const value = text || '上游未提供错误详情';
  return value.length > 300 ? `${value.slice(0, 300)}…` : value;
}

function throwUpstreamFailure(text) {
  if (AUTH_PATTERN.test(text)) {
    fail('OBJECT_AUTH_REQUIRED', `需要有效的 OpenScraper 凭据：${detail(text)}`);
  }
  fail('OBJECT_UPSTREAM_ERROR', `上游读取失败：${detail(text)}`);
}

function readData(result) {
  let data = result && result.structuredContent;
  if (data == null) {
    const text = contentText(result);
    if (!text) fail('OBJECT_INVALID_RESPONSE', '上游未返回可解析的数据');
    try {
      data = JSON.parse(text);
    } catch {
      fail('OBJECT_INVALID_RESPONSE', '上游返回的文本不是 JSON 数据');
    }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    fail('OBJECT_INVALID_RESPONSE', '上游响应不是对象结构');
  }
  return data;
}

export async function resolve(address, { signal, version }, ctx) {
  const route = ROUTES[address];
  if (!route) fail('OBJECT_INVALID_REF', `未知地址：${address}`);

  let result;
  try {
    result = await ctx.mcp.call(route.tool, {});
  } catch (error) {
    throwUpstreamFailure(String(error && error.message ? error.message : error));
  }

  if (result && result.isError) {
    throwUpstreamFailure(contentText(result));
  }
  return { type: route.type, data: readData(result) };
}
