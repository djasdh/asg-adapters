async function readTool(tool, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(tool, {});
  } catch (error) {
    throw Object.assign(new Error(`读取 ${tool} 失败：${error?.message ?? '上游调用异常'}`), {
      code: 'UPSTREAM_ERROR',
    });
  }
  if (!result || result.isError) {
    const detail = result?.content?.[0]?.text ?? '上游返回错误';
    throw Object.assign(new Error(`读取 ${tool} 失败：${detail}`), { code: 'UPSTREAM_ERROR' });
  }
  return decodeResult(result);
}

function decodeResult(result) {
  if (result.structuredContent !== undefined) {
    return normalizePayload(result.structuredContent);
  }
  const block = Array.isArray(result.content)
    ? result.content.find((item) => item?.type === 'text' && typeof item.text === 'string')
    : undefined;
  if (!block) {
    throw Object.assign(new Error('上游响应缺少可解析的数据'), { code: 'UPSTREAM_ERROR' });
  }
  let parsed;
  try {
    parsed = JSON.parse(block.text);
  } catch {
    throw Object.assign(new Error('上游文本响应不是合法 JSON'), { code: 'UPSTREAM_ERROR' });
  }
  return normalizePayload(parsed);
}

function normalizePayload(payload) {
  if (payload === null || payload === undefined) {
    throw Object.assign(new Error('上游响应数据为空'), { code: 'UPSTREAM_ERROR' });
  }
  if (typeof payload === 'object' && !Array.isArray(payload)) {
    return payload;
  }
  return { items: payload };
}

export async function resolve(address, _options, ctx) {
  if (address === 'event=upcoming') {
    return { type: 'event', data: await readTool('upcoming_events', ctx) };
  }
  if (address === 'news=latest') {
    return { type: 'news', data: await readTool('latest_news', ctx) };
  }
  throw Object.assign(new Error('未知地址，仅支持 event=upcoming 与 news=latest'), {
    code: 'OBJECT_INVALID_REF',
  });
}
