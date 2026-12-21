const TOOL = 'restaurantdoctor_cost_recipe';
const PREFIX = 'recipe=';

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function decodePayload(address) {
  if (!address.startsWith(PREFIX)) throw invalidRef('未知地址');
  let payload;
  try {
    payload = JSON.parse(decodeURIComponent(address.slice(PREFIX.length)));
  } catch {
    throw invalidRef('配方参数不是合法的 URL 编码 JSON');
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw invalidRef('配方参数必须是 JSON 对象');
  }
  return payload;
}

function parseResponse(result) {
  if (result?.isError) {
    const text = result.content?.map((item) => item.text).filter(Boolean).join('；');
    throw Object.assign(new Error(text || '上游工具返回错误'), { code: 'OBJECT_UPSTREAM_ERROR' });
  }
  let data = result?.structuredContent;
  if (data === undefined || data === null) {
    try {
      data = JSON.parse(result?.content?.[0]?.text ?? 'null');
    } catch {
      throw new Error('上游响应不是合法 JSON');
    }
  }
  if (!data || typeof data !== 'object') throw new Error('上游响应缺少结构化结果');
  return data;
}

export async function resolve(address, _options, ctx) {
  const payload = decodePayload(address);
  const result = await ctx.mcp.call(TOOL, payload);
  return { type: 'recipe', data: parseResponse(result) };
}
