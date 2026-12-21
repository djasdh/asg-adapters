const TOOLS = {
  escrow: { tool: 'get_export_escrow_rules', type: 'escrow' },
  guide: { tool: 'list_export_guides', type: 'guide' },
  inspection: { tool: 'get_sample_inspection_report', type: 'inspection' },
};

function parseResult(result) {
  if (!result || result.isError) throw new Error('上游读取失败');
  if (result.structuredContent != null) return result.structuredContent;
  const text = result.content?.[0]?.text;
  if (typeof text !== 'string' || !text.trim()) throw new Error('上游响应为空');
  return JSON.parse(text);
}

function validate(data) {
  if (data == null) throw new Error('上游响应缺少业务数据');
  return data;
}

export async function resolve(address, options, ctx) {
  const match = /^([a-z_]+)=default$/.exec(address);
  const entry = match && TOOLS[match[1]];
  if (!entry) throw Object.assign(new Error('未知地址'), { code: 'OBJECT_INVALID_REF' });
  const result = await ctx.mcp.call(entry.tool, {});
  const data = validate(parseResult(result));
  return { type: entry.type, data };
}
