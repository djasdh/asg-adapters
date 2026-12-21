const TYPES = {
  audio: { tool: 'get_audio' },
  feed: { tool: 'get_feed' },
  image: { tool: 'get_image' },
  'music-track': { tool: 'get_music_track' },
  subtitle: { tool: 'get_subtitle' },
  video: { tool: 'get_video' },
};

const REF = /^([a-z][a-z-]*)=([A-Za-z0-9_-]{1,128})$/;

function fail(message, code) {
  return Object.assign(new Error(message), code ? { code } : {});
}

function textOf(result) {
  const content = result && result.content;
  if (!Array.isArray(content)) return '';
  const block = content.find((item) => item && item.type === 'text');
  return block && typeof block.text === 'string' ? block.text : '';
}

function mapUpstreamError(result) {
  const text = textOf(result);
  if (/401|403|unauthor|forbidden|api[\s_-]?key/i.test(text)) {
    return fail('需要有效的 RIXL API Key 才能读取该对象', 'OBJECT_AUTH_REQUIRED');
  }
  if (/404|not[\s_-]?found|does not exist/i.test(text)) {
    return fail('对象不存在', 'OBJECT_NOT_FOUND');
  }
  return fail(text || '上游读取失败');
}

function parsePayload(result) {
  if (result && result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = textOf(result);
  if (!text) throw fail('上游未返回可解析数据');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游返回非 JSON 数据');
  }
}

export async function resolve(address, { signal, version }, ctx) {
  const match = REF.exec(String(address || ''));
  const spec = match && TYPES[match[1]];
  if (!spec) throw fail('未知地址', 'OBJECT_INVALID_REF');
  const result = await ctx.mcp.call(spec.tool, { id: match[2] });
  if (result && result.isError) throw mapUpstreamError(result);
  const data = parsePayload(result);
  return { type: match[1], data, version };
}
