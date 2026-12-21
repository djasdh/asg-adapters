const LIST_JOBS_SOURCE = 'officeevals_list_jobs';

function readPayload(result) {
  if (result?.isError) {
    throw new Error('读取 OfficeEvals 数据失败');
  }
  if (result?.structuredContent !== undefined) {
    return result.structuredContent;
  }
  const text = result?.content?.find?.((part) => part.type === 'text')?.text;
  if (typeof text !== 'string') {
    throw new Error('OfficeEvals 返回了无法解析的响应');
  }
  return JSON.parse(text);
}

export async function resolve(address, _options, ctx) {
  if (address !== 'jobs=all') {
    throw Object.assign(new Error('未知的 OfficeEvals 地址'), {
      code: 'OBJECT_INVALID_REF',
    });
  }
  const result = await ctx.mcp.call(LIST_JOBS_SOURCE, {});
  return { type: 'jobs', data: readPayload(result) };
}
