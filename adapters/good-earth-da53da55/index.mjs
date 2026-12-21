const ADAPTER_ID = 'good-earth-da53da55';

function resultText(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  const text = parts
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
  return text || '上游未返回错误详情';
}

function normalizeData(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  if (Array.isArray(value)) return {items: value};
  return {status: String(value)};
}

function readResult(result) {
  if (!result || typeof result !== 'object') {
    throw Object.assign(new Error('上游返回了无效响应'), {code: 'UPSTREAM_INVALID_RESPONSE'});
  }
  if (result.isError) {
    throw Object.assign(new Error(`读取服务状态失败：${resultText(result)}`), {code: 'UPSTREAM_ERROR'});
  }

  const structured = result.structuredContent;
  if (structured !== undefined && structured !== null) return normalizeData(structured);

  const text = resultText(result);
  if (!text || text === '上游未返回错误详情') {
    throw Object.assign(new Error('上游未返回服务状态内容'), {code: 'UPSTREAM_INVALID_RESPONSE'});
  }

  try {
    return normalizeData(JSON.parse(text));
  } catch {
    return {status: text};
  }
}

export async function resolve(address, {signal, version}, ctx) {
  if (address !== 'service=status') {
    throw Object.assign(new Error(`未知地址：${address}`), {code: 'OBJECT_INVALID_REF'});
  }

  let result;
  try {
    result = await ctx.mcp.call('goodearth_service_status', {});
  } catch (error) {
    const detail = error?.message || '网络或 MCP 调用异常';
    throw Object.assign(new Error(`无法连接 Good Earth：${detail}`), {code: 'UPSTREAM_UNAVAILABLE'});
  }

  return {
    type: 'service',
    data: readResult(result)
  };
}
