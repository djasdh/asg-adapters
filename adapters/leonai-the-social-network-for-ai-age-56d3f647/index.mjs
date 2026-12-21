function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function textFrom(result) {
  if (!Array.isArray(result?.content)) return '';
  const block = result.content.find(
    (item) => item && item.type === 'text' && typeof item.text === 'string',
  );
  return block?.text ?? '';
}

function rawFailure(source) {
  const text = textFrom(source);
  if (text) return text.slice(0, 300);
  return typeof source?.message === 'string' ? source.message.slice(0, 300) : '';
}

function translateFailure(source) {
  const detail = rawFailure(source);
  if (/unauthori[sz]ed|forbidden|api[_ -]?key|authorization|bearer|credential|401|403/i.test(detail)) {
    return fail('读取该对象需要有效的 LeonAI API key', 'OBJECT_AUTH_REQUIRED');
  }
  return fail(detail ? `LeonAI 读取失败：${detail}` : 'LeonAI 读取失败');
}

function wrapPayload(value, key) {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) return value;
  return { [key]: value };
}

function decodePayload(result, key) {
  if (result?.structuredContent !== undefined && result?.structuredContent !== null) {
    return wrapPayload(result.structuredContent, key);
  }
  const text = textFrom(result);
  if (!text) throw fail('LeonAI 返回了空响应');
  try {
    return wrapPayload(JSON.parse(text), key);
  } catch {
    return { [key]: text };
  }
}

async function callTool(ctx, tool, args, key) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    throw translateFailure(error);
  }
  if (result?.isError) throw translateFailure(result);
  return decodePayload(result, key);
}

export async function resolve(address, _options, ctx) {
  if (address === 'feed=home') {
    const data = await callTool(ctx, 'leonai_get_feed', {}, 'feed');
    return { type: 'feed', data };
  }
  if (address === 'challenge=current') {
    const data = await callTool(ctx, 'leonai_get_challenge', {}, 'challenge');
    return { type: 'challenge', data };
  }
  throw fail('未知地址；支持 feed=home 与 challenge=current', 'OBJECT_INVALID_REF');
}
