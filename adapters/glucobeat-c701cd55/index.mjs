const ADAPTER_ID = 'glucobeat-c701cd55';
const PROFILE_REF = /^profile=me$/;

function failure(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function parseProfile(result) {
  if (result?.structuredContent != null) return result.structuredContent;

  const text = result?.content?.[0]?.text;
  if (typeof text !== 'string') {
    throw failure('GlucoBeat 未返回个人资料内容', 'OBJECT_NOT_FOUND');
  }

  try {
    return JSON.parse(text);
  } catch {
    throw failure('GlucoBeat 返回的个人资料不是有效 JSON', 'OBJECT_NOT_FOUND');
  }
}

export async function resolve(address, _options, ctx) {
  if (!PROFILE_REF.test(address)) {
    throw failure(`未知的 ${ADAPTER_ID} 地址`, 'OBJECT_INVALID_REF');
  }

  const result = await ctx.mcp.call('glucobeat_get_profile', {});
  if (result?.isError) {
    throw failure('读取 GlucoBeat 个人资料失败');
  }

  const data = parseProfile(result);
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw failure('GlucoBeat 返回的个人资料格式无效', 'OBJECT_NOT_FOUND');
  }

  return { type: 'profile', data };
}
