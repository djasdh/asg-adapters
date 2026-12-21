const routes = new Map([
  ['service=info', { type: 'service', tool: 'get_service_info' }],
  ['limits=current', { type: 'limits', tool: 'check_limits' }],
  ['presets=all', { type: 'presets', tool: 'list_presets' }],
]);

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function textOf(result) {
  return result?.content?.find?.((part) => part?.type === 'text')?.text;
}

function decodePayload(result) {
  if (result?.isError) {
    throw new Error(textOf(result) || '上游读取失败');
  }
  let data = result?.structuredContent;
  if (data === undefined) {
    const text = textOf(result);
    if (typeof text !== 'string') throw new Error('上游未返回可解析内容');
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error('上游返回内容不是 JSON');
    }
  }
  if (!isObject(data)) throw new Error('上游返回内容格式不符');
  return data;
}

export async function resolve(address, _options, ctx) {
  const route = routes.get(address);
  if (!route) {
    throw Object.assign(new Error('未知地址'), { code: 'OBJECT_INVALID_REF' });
  }
  const result = await ctx.mcp.call(route.tool, {});
  return { type: route.type, data: decodePayload(result) };
}
