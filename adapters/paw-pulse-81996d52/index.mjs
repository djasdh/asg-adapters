const TOOL_NAME = 'get_status';
const REF_PATTERN = /^monitor=([A-Za-z0-9][A-Za-z0-9_-]{0,127})$/;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function collectText(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  return parts
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function parseJson(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function readResult(result) {
  const text = collectText(result);
  if (result?.isError) {
    if (/not[\s_-]*found|无法找到|不存在|404/i.test(text)) {
      throw fail('OBJECT_NOT_FOUND', 'Paw Pulse 监控不存在');
    }
    if (/auth|token|forbidden|unauthori[sz]ed|401|403/i.test(text)) {
      throw fail('OBJECT_AUTH_REQUIRED', '该监控为私有监控，需要管理凭据');
    }
    throw new Error(`Paw Pulse 调用失败${text ? `：${text}` : ''}`);
  }
  const data = result?.structuredContent ?? parseJson(text);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Paw Pulse 响应不是有效的对象数据');
  }
  return data;
}

export async function resolve(address, _options, ctx) {
  const match = REF_PATTERN.exec(String(address ?? ''));
  if (!match) {
    throw fail('OBJECT_INVALID_REF', '无法识别的 Paw Pulse 地址，应为 monitor=<id>');
  }
  const result = await ctx.mcp.call(TOOL_NAME, { id: match[1] });
  const data = readResult(result);
  return { type: 'monitor', data };
}
