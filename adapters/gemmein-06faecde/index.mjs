const TOOL_BY_DOCUMENT = {
  guide: 'guide',
  reference: 'reference',
  'reaffirm-template': 'reaffirm_template'
};

function decodeResult(result) {
  if (result?.isError) {
    throw Object.assign(new Error('上游文档读取失败'), { code: 'OBJECT_NOT_FOUND' });
  }
  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object') return structured;
  const textItem = Array.isArray(result?.content)
    ? result.content.find((item) => item?.type === 'text' && typeof item.text === 'string')
    : null;
  if (!textItem) throw new Error('上游响应缺少可读内容');
  try {
    const parsed = JSON.parse(textItem.text);
    return parsed && typeof parsed === 'object' ? parsed : { text: textItem.text };
  } catch {
    return { text: textItem.text };
  }
}

function parseDocumentAddress(address) {
  const match = /^document=([a-z0-9-]+)$/.exec(address);
  const tool = match && TOOL_BY_DOCUMENT[match[1]];
  if (!tool) {
    throw Object.assign(new Error('未知文档地址'), { code: 'OBJECT_INVALID_REF' });
  }
  return tool;
}

export async function resolve(address, _options, ctx) {
  const tool = parseDocumentAddress(address);
  const result = await ctx.mcp.call(tool, {});
  return { type: 'document', data: decodeResult(result) };
}
