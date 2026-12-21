const TOOL = 'modelrunner_get_model';

function adapterError(message, code) {
  return Object.assign(new Error(message), {code});
}

function parseRef(address) {
  const match = /^model=(.+)$/.exec(address);
  if (!match) {
    throw adapterError('地址必须是 model=<model_id>', 'OBJECT_INVALID_REF');
  }
  let id;
  try {
    id = decodeURIComponent(match[1]);
  } catch {
    throw adapterError('模型 ID 不是有效的 URL 编码', 'OBJECT_INVALID_REF');
  }
  if (!id || id.trim() !== id || /[\s/?#]/.test(id)) {
    throw adapterError('模型 ID 为空或包含不允许的字符', 'OBJECT_INVALID_REF');
  }
  return id;
}

function classifyUpstreamError(error) {
  const message = error && error.message ? String(error.message) : String(error ?? '未知错误');
  if (/401|403|unauthori[sz]ed|forbidden|oauth|authentication|login/i.test(message)) {
    return adapterError('需要先完成 ModelRunner 的 OAuth 授权', 'OBJECT_AUTH_REQUIRED');
  }
  if (/404|not found|unknown model|no such model/i.test(message)) {
    return adapterError('ModelRunner 中不存在该模型', 'OBJECT_NOT_FOUND');
  }
  return adapterError(`ModelRunner 读取失败：${message}`, 'OBJECT_UPSTREAM_ERROR');
}

function readTextPayload(result) {
  const content = Array.isArray(result.content) ? result.content : [];
  const textPart = content.find(part => part && part.type === 'text' && typeof part.text === 'string');
  if (!textPart) {
    throw adapterError('上游未返回 JSON 内容', 'OBJECT_INVALID_RESPONSE');
  }
  try {
    return JSON.parse(textPart.text);
  } catch {
    throw adapterError('上游返回的内容不是有效 JSON', 'OBJECT_INVALID_RESPONSE');
  }
}

function extractModel(result) {
  const data = result.structuredContent ?? readTextPayload(result);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw adapterError('上游返回的模型数据不是对象', 'OBJECT_INVALID_RESPONSE');
  }
  return data;
}

export async function resolve(address, _options, ctx) {
  const modelId = parseRef(address);
  let result;
  try {
    result = await ctx.mcp.call(TOOL, {model_id: modelId});
  } catch (error) {
    throw classifyUpstreamError(error);
  }
  if (result && result.isError) {
    const content = Array.isArray(result.content) ? result.content : [];
    const text = content.find(part => part && typeof part.text === 'string');
    throw classifyUpstreamError(new Error(text ? text.text : '上游工具返回错误'));
  }
  return {type: 'model', data: extractModel(result)};
}
