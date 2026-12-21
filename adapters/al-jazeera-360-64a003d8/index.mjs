const SECTION_BY_TYPE = Object.freeze({
  chat: 'Talk Show',
  podcast: 'Podcast',
});

function fail(message, code) {
  throw Object.assign(new Error(message), code ? { code } : {});
}

function payloadOf(result) {
  if (result?.isError) fail('上游读取失败', 'OBJECT_NOT_FOUND');
  if (result?.structuredContent != null) return result.structuredContent;
  const text = result?.content?.find?.((part) => part?.type === 'text')?.text;
  if (typeof text !== 'string' || !text.trim()) {
    fail('上游未返回文本内容', 'OBJECT_NOT_FOUND');
  }
  try {
    return JSON.parse(text);
  } catch {
    fail('上游返回内容无法解析', 'OBJECT_NOT_FOUND');
  }
}

function sectionData(raw) {
  if (Array.isArray(raw)) {
    if (raw.length === 0) fail('上游栏目内容为空', 'OBJECT_NOT_FOUND');
    return { items: raw };
  }
  if (!raw || typeof raw !== 'object') fail('上游返回格式无效', 'OBJECT_NOT_FOUND');
  if (raw.error) fail(String(raw.error), 'OBJECT_NOT_FOUND');
  if (Object.keys(raw).length === 0) fail('上游栏目内容为空', 'OBJECT_NOT_FOUND');
  return raw;
}

export async function resolve(address, _context, ctx) {
  const match = /^(chat|podcast)=(.+)$/.exec(address);
  if (!match) fail('未知地址', 'OBJECT_INVALID_REF');
  const type = match[1];
  const sectionId = match[2].trim();
  if (SECTION_BY_TYPE[type] !== sectionId) {
    fail('地址与对象类型不匹配', 'OBJECT_INVALID_REF');
  }
  const result = await ctx.mcp.call('aj360_browse_section', { section_id: sectionId });
  return { type, data: sectionData(payloadOf(result)) };
}
