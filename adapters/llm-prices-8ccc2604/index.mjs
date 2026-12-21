const SOURCE = 'llm_prices_8ccc2604_get_model_offers';
const MODEL_REF = /^model=([^\s=]+)$/;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function textOf(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  const block = blocks.find(item => item && item.type === 'text' && typeof item.text === 'string');
  return block ? block.text.trim() : '';
}

function upstreamError(result) {
  const detail = textOf(result);
  const notFound = /not[\s_-]*found|unknown[\s_-]*model|no such model/i.test(detail);
  const message = detail ? `上游读取失败：${detail}` : '上游读取失败';
  return fail(message, notFound ? 'OBJECT_NOT_FOUND' : 'OBJECT_UPSTREAM_ERROR');
}

function unwrap(result) {
  if (!result || result.isError) throw upstreamError(result);

  let data = result.structuredContent;
  if (data === undefined || data === null) {
    const text = textOf(result);
    try {
      data = JSON.parse(text);
    } catch {
      throw fail('上游响应不是有效 JSON', 'OBJECT_INVALID_RESPONSE');
    }
  }

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw fail('上游响应不是对象', 'OBJECT_INVALID_RESPONSE');
  }
  return data;
}

export async function resolve(address, _options, ctx) {
  const match = MODEL_REF.exec(address);
  if (!match) {
    throw fail('未知模型地址，应为 model=<model_key>', 'OBJECT_INVALID_REF');
  }

  const result = await ctx.mcp.call(SOURCE, { model_key: match[1] });
  return { type: 'model', data: unwrap(result) };
}
