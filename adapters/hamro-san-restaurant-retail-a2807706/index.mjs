const ADAPTER_ID = 'hamro-san-restaurant-retail-a2807706';

const ROUTES = new Map([
  ['stock=low', { type: 'stock', tool: 'low_stock_items', wrapReport: true }],
  ['store=current', { type: 'store', tool: 'dashboard_summary', wrapReport: false }],
]);

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function firstText(result) {
  if (!Array.isArray(result?.content)) return null;
  const block = result.content.find(
    (part) => part?.type === 'text' && typeof part.text === 'string',
  );
  return block ? block.text : null;
}

function parsePayload(result) {
  if (result?.isError) {
    const detail = firstText(result);
    throw fail(
      `上游工具返回错误${detail ? `：${detail.slice(0, 200)}` : ''}`,
      'OBJECT_UPSTREAM_ERROR',
    );
  }
  if (result?.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = firstText(result);
  if (!text) throw fail('上游未返回可解析的数据', 'OBJECT_UPSTREAM_INVALID');
  try {
    const parsed = JSON.parse(text);
    if (parsed === null) throw new Error('null payload');
    return parsed;
  } catch {
    throw fail('上游文本内容不是有效的 JSON 数据', 'OBJECT_UPSTREAM_INVALID');
  }
}

export async function resolve(address, { signal } = {}, ctx) {
  const route = ROUTES.get(address);
  if (!route) {
    throw fail('未知地址，仅支持 stock=low 或 store=current', 'OBJECT_INVALID_REF');
  }
  if (signal?.aborted) throw fail('请求已取消', 'OBJECT_CANCELLED');

  const result = await ctx.mcp.call(route.tool, {});
  const payload = parsePayload(result);

  if (signal?.aborted) throw fail('请求已取消', 'OBJECT_CANCELLED');
  if (route.wrapReport) {
    return { type: route.type, data: { report: payload }, adapter: ADAPTER_ID };
  }
  if (!isRecord(payload)) {
    throw fail('上游经营概览不是对象', 'OBJECT_UPSTREAM_INVALID');
  }
  return { type: route.type, data: payload, adapter: ADAPTER_ID };
}
