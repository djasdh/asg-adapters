const ADAPTER_ID = 'tuck-exact-mb-video-bitrate-upload-l-f8c13784';
const GUIDE_TOOL = 'tuck_app_guide';

function extractError(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content.find((item) => item && item.type === 'text')?.text;
  if (typeof text === 'string' && text.trim()) {
    return `读取失败：${text.trim().slice(0, 200)}`;
  }
  return '读取失败';
}

function readData(result) {
  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object' && !Array.isArray(structured)) {
    return structured;
  }
  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content.find((item) => item && item.type === 'text')?.text;
  if (typeof text !== 'string' || !text.trim()) return null;
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    return { text };
  } catch {
    return { text };
  }
}

export async function resolve(address, _options, ctx) {
  const match = /^video=guide$/.exec(address);
  if (!match) {
    throw Object.assign(new Error(`未知地址：${ADAPTER_ID}@${address}`), {
      code: 'OBJECT_INVALID_REF',
    });
  }
  const result = await ctx.mcp.call(GUIDE_TOOL, {});
  if (!result || result.isError) {
    throw Object.assign(new Error(extractError(result)), {
      code: 'OBJECT_UNAVAILABLE',
    });
  }
  const data = readData(result);
  if (!data) {
    throw new Error('上游返回为空或格式异常');
  }
  return { type: 'video', data };
}
