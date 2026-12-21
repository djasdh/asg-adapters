const OBJECTS = {
  contract: { ref: 'summary', tool: 'public_contracts_summary' },
  transit: { ref: 'operators', tool: 'transit_operators' },
  weather: { ref: 'warnings', tool: 'weather_warnings' },
};

const REF_PATTERN = /^(contract|transit|weather)=([a-z]+)$/;

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function textOf(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  const block = blocks.find((item) => item?.type === 'text' && typeof item.text === 'string');
  return block?.text;
}

function errorText(result) {
  const text = textOf(result);
  return text ? `：${text.slice(0, 200)}` : '';
}

function normalize(value) {
  if (Array.isArray(value)) return { items: value };
  if (value && typeof value === 'object') return value;
  throw fail('上游未返回对象数据', 'OBJECT_INVALID_RESPONSE');
}

function decode(result) {
  if (result?.isError) {
    throw fail(`上游工具返回错误${errorText(result)}`, 'OBJECT_UPSTREAM_ERROR');
  }

  if (result?.structuredContent !== undefined) {
    return normalize(result.structuredContent);
  }

  const text = textOf(result);
  if (text === undefined) {
    throw fail('上游未返回可解析的数据', 'OBJECT_INVALID_RESPONSE');
  }

  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw fail('上游文本响应不是 JSON', 'OBJECT_INVALID_RESPONSE');
  }
  return normalize(value);
}

export async function resolve(address, _options, ctx) {
  const match = REF_PATTERN.exec(address);
  if (!match) throw fail('未知地址', 'OBJECT_INVALID_REF');

  const spec = OBJECTS[match[1]];
  if (!spec || spec.ref !== match[2]) throw fail('对象不存在', 'OBJECT_NOT_FOUND');
  if (typeof ctx?.mcp?.call !== 'function') {
    throw fail('MCP 调用不可用', 'OBJECT_UPSTREAM_ERROR');
  }

  let result;
  try {
    result = await ctx.mcp.call(spec.tool, {});
  } catch (error) {
    throw fail(`上游调用失败：${error?.message ?? '未知错误'}`, 'OBJECT_UPSTREAM_ERROR');
  }

  return { type: match[1], data: decode(result) };
}
