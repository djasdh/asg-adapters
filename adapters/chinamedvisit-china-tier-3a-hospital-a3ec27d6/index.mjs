const TOOL_NAME = 'estimate_china_medical_cost';
const REF_PATTERN = /^price=([A-Za-z][A-Za-z0-9_.-]{0,63})$/;

function errorText(result) {
  const parts = Array.isArray(result.content) ? result.content : [];
  const texts = parts
    .filter((item) => item && item.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text.trim())
    .filter(Boolean);
  return texts.join('；') || '上游工具返回错误';
}

function parseData(result) {
  let data = result.structuredContent;
  if (data === undefined || data === null) {
    const part = Array.isArray(result.content) ? result.content[0] : undefined;
    if (!part || typeof part.text !== 'string') {
      throw Object.assign(new Error('上游响应缺少可解析的数据'), { code: 'OBJECT_INVALID_RESPONSE' });
    }
    try {
      data = JSON.parse(part.text);
    } catch {
      throw Object.assign(new Error('上游响应不是合法 JSON'), { code: 'OBJECT_INVALID_RESPONSE' });
    }
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw Object.assign(new Error('上游响应不是费用参考对象'), { code: 'OBJECT_INVALID_RESPONSE' });
  }
  return data;
}

export async function resolve(address, _options, ctx) {
  const match = REF_PATTERN.exec(address);
  if (!match) {
    throw Object.assign(new Error('未知的费用参考地址'), { code: 'OBJECT_INVALID_REF' });
  }

  const result = await ctx.mcp.call(TOOL_NAME, { procedureId: match[1] });
  if (result.isError) {
    const message = errorText(result);
    const notFound = /unknown|invalid|enum|not\s*found|不支持|未知|无效/i.test(message);
    throw Object.assign(new Error(`费用参考读取失败：${message}`), {
      code: notFound ? 'OBJECT_NOT_FOUND' : 'OBJECT_UPSTREAM_ERROR'
    });
  }

  return { type: 'price', data: parseData(result) };
}
