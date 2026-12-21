const STOCK_REF = /^stock=([A-Za-z][A-Za-z0-9.-]{0,9})$/;

function fail(message, code) {
  return Object.assign(new Error(message), code ? { code } : {});
}

function unwrapResult(result) {
  if (!result || result.isError) {
    const detail = result?.content?.find?.((item) => item.type === 'text')?.text;
    throw fail(detail ? `读取股票快照失败：${detail}` : '读取股票快照失败', 'OBJECT_UNAVAILABLE');
  }
  if (result.structuredContent != null) return result.structuredContent;

  const text = result.content?.find?.((item) => item.type === 'text')?.text;
  if (typeof text !== 'string') {
    throw fail('上游未返回可解析的股票快照', 'OBJECT_UNAVAILABLE');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游股票快照不是有效 JSON', 'OBJECT_UNAVAILABLE');
  }
}

export async function resolve(address, { signal }, ctx) {
  const match = STOCK_REF.exec(address);
  if (!match) throw fail('未知地址', 'OBJECT_INVALID_REF');

  const symbol = match[1].toUpperCase();
  const result = await ctx.mcp.call('hyperodds_stock', { symbol });
  const data = unwrapResult(result);
  if (data === null || typeof data !== 'object') {
    throw fail('上游股票快照格式无效', 'OBJECT_UNAVAILABLE');
  }

  return { type: 'stock', data };
}
