const TOOL_GET_DOC = 'finatic_portfolio_062cf498_get_doc';

function invalidRef() {
  return Object.assign(
    new Error('无效的文档地址，应为 document=/docs/<页面路径>'),
    { code: 'OBJECT_INVALID_REF' }
  );
}

function contentText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function upstreamError(result) {
  const detail = contentText(result).trim();
  if (/not[ -]?found|\b404\b/i.test(detail)) {
    return Object.assign(
      new Error(`Finatic 文档不存在：${detail || '未找到'}`),
      { code: 'OBJECT_NOT_FOUND' }
    );
  }
  return new Error(`读取 Finatic 文档失败：${detail || '上游未提供错误信息'}`);
}

function parseDocument(result, path) {
  const structured = result?.structuredContent;
  if (typeof structured === 'string' && structured.trim()) {
    return { path, markdown: structured };
  }
  if (structured && typeof structured === 'object' && !Array.isArray(structured)) {
    if (Object.keys(structured).length === 0) {
      throw new Error('Finatic 返回了空文档');
    }
    return structured;
  }
  const markdown = contentText(result).trim();
  if (!markdown) {
    throw new Error('Finatic 返回了空文档');
  }
  return { path, markdown };
}

export async function resolve(address, options, ctx) {
  const match = /^document=(\/docs\/[A-Za-z0-9][A-Za-z0-9._~\/-]*)$/.exec(address);
  if (!match) throw invalidRef();

  const path = match[1];
  if (path.includes('//') || path.split('/').includes('..')) {
    throw invalidRef();
  }

  let result;
  try {
    result = await ctx.mcp.call(TOOL_GET_DOC, { path });
  } catch (error) {
    throw new Error(`读取 Finatic 文档失败：${error?.message || '上游调用异常'}`);
  }

  if (result?.isError) throw upstreamError(result);
  return { type: 'document', data: parseDocument(result, path) };
}
