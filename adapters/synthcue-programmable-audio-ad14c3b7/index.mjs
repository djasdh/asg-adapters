const RESOURCES = {
  'voice_catalog=all': { type: 'voice_catalog', tool: 'list_voices' },
  'credit_balance=current': { type: 'credit_balance', tool: 'get_balance' }
};

const AUTH_PATTERN = /401|unauthori[sz]ed|403|forbidden|api[\s_-]?key|bearer|credential|token/i;

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function textOf(result) {
  if (typeof result === 'string') return result;
  const content = result?.content;
  if (!Array.isArray(content)) return '';
  return content
    .filter(part => part?.type === 'text' && typeof part.text === 'string')
    .map(part => part.text)
    .join('\n');
}

function callFailure(error) {
  const message = error instanceof Error
    ? error.message
    : textOf(error) || 'SynthCue 上游调用失败';
  const code = AUTH_PATTERN.test(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR';
  return fail(message || 'SynthCue 上游调用失败', code);
}

function readPayload(result) {
  let value = result?.structuredContent;
  if (value === undefined || value === null) {
    const text = textOf(result).trim();
    if (!text) throw fail('SynthCue 上游未返回内容', 'OBJECT_INVALID_RESPONSE');
    try {
      value = JSON.parse(text);
    } catch {
      throw fail('SynthCue 返回内容不是有效 JSON', 'OBJECT_INVALID_RESPONSE');
    }
  }
  if (value === null || typeof value !== 'object') {
    throw fail('SynthCue 返回结构无效', 'OBJECT_INVALID_RESPONSE');
  }
  return Array.isArray(value) ? { items: value } : value;
}

export async function resolve(address, _options, ctx) {
  const resource = RESOURCES[address];
  if (!resource) throw fail('未知的 SynthCue 地址', 'OBJECT_INVALID_REF');

  let result;
  try {
    result = await ctx.mcp.call(resource.tool, {});
  } catch (error) {
    throw callFailure(error);
  }
  if (result?.isError) throw callFailure(result);
  return { type: resource.type, data: readPayload(result) };
}
