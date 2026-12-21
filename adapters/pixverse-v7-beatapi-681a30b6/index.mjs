function asError(message, code) {
  return Object.assign(new Error(message), { code });
}

function parsePayload(result) {
  if (result.isError) {
    const text = (result.content ?? [])
      .map((item) => (typeof item.text === 'string' ? item.text : ''))
      .join(' ')
      .trim();
    if (/401|403|unauthor|api[ -]?key|bearer/i.test(text)) {
      throw asError('上游要求有效的 BeatAPI API 密钥', 'OBJECT_AUTH_REQUIRED');
    }
    throw asError(text || '上游工具返回错误', 'OBJECT_UPSTREAM');
  }

  if (result.structuredContent != null) return result.structuredContent;
  const text = result.content?.find((item) => typeof item.text === 'string')?.text;
  if (!text) throw asError('上游返回为空', 'OBJECT_UPSTREAM');

  try {
    return JSON.parse(text);
  } catch {
    throw asError('上游返回不是有效 JSON', 'OBJECT_UPSTREAM');
  }
}

function payloadHasModel(data, modelId) {
  if (data && typeof data === 'object') {
    if (typeof data.model === 'string' && data.model.toLowerCase() === modelId) return true;
    if (Array.isArray(data.models)) {
      return data.models.some(
        (entry) => typeof entry === 'string'
          ? entry.toLowerCase() === modelId
          : typeof entry?.id === 'string' && entry.id.toLowerCase() === modelId,
      );
    }
  }

  let serialized;
  try {
    serialized = JSON.stringify(data);
  } catch {
    return false;
  }
  return typeof serialized === 'string' && serialized.toLowerCase().includes(modelId);
}

export async function resolve(address, { signal, version }, ctx) {
  const match = /^model=([a-zA-Z0-9][a-zA-Z0-9._-]{0,63})$/.exec(address);
  if (!match) {
    throw asError('未知地址，格式应为 model=<模型ID>', 'OBJECT_INVALID_REF');
  }

  const modelId = match[1].toLowerCase();
  const result = await ctx.mcp.call('pixverse_v7_pricing_and_specs', {});
  const data = parsePayload(result);

  if (!data || typeof data !== 'object') {
    throw asError('上游规格数据格式异常', 'OBJECT_UPSTREAM');
  }
  if (!payloadHasModel(data, modelId)) {
    throw asError(`未找到模型 ${match[1]} 的规格信息`, 'OBJECT_NOT_FOUND');
  }

  return { type: 'model', data };
}
