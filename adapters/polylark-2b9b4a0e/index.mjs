const TOOL_CATALOG = 'polylark_catalog';
const TOOL_BALANCE = 'polylark_balance';

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function textPart(result) {
  const content = result && Array.isArray(result.content) ? result.content : [];
  const part = content.find(
    (item) => item && item.type === 'text' && typeof item.text === 'string'
  );
  return part ? part.text : '';
}

function payloadOf(result) {
  if (!result || typeof result !== 'object') {
    throw fail('PolyLark 返回无效结果', 'UPSTREAM_ERROR');
  }
  const detail = textPart(result);
  if (result.isError) {
    const message = detail ? `PolyLark 读取失败：${detail.slice(0, 300)}` : 'PolyLark 读取失败';
    throw fail(message, 'UPSTREAM_ERROR');
  }
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  if (!detail) {
    throw fail('PolyLark 返回空结果', 'UPSTREAM_ERROR');
  }
  try {
    return JSON.parse(detail);
  } catch {
    throw fail('PolyLark 返回内容不是 JSON', 'UPSTREAM_ERROR');
  }
}

async function readObject(ctx, tool, type) {
  const data = payloadOf(await ctx.mcp.call(tool, {}));
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw fail('PolyLark 返回的业务数据不是对象', 'UPSTREAM_ERROR');
  }
  return { type, data };
}

export async function resolve(address, _options, ctx) {
  if (/^catalog=all$/.test(address)) {
    return readObject(ctx, TOOL_CATALOG, 'catalog');
  }
  if (/^balance=account$/.test(address)) {
    return readObject(ctx, TOOL_BALANCE, 'balance');
  }
  throw fail('未知地址，支持 catalog=all 或 balance=account', 'OBJECT_INVALID_REF');
}
