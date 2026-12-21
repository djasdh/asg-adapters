const TOOL_WORKFLOW = 'get_workflow';
const TOOL_CONNECTORS = 'list_connectors';

function errorFromTool(result) {
  const text = Array.isArray(result?.content)
    ? result.content.filter((item) => item?.type === 'text' && typeof item.text === 'string').map((item) => item.text).join('\n').trim()
    : '';
  const message = text || 'Fabrik 上游工具返回错误';
  let code;
  if (/(not[\s_-]*found|\b404\b)/i.test(message)) {
    code = 'OBJECT_NOT_FOUND';
  } else if (/(auth|oauth|sign[\s_-]*in|log[\s_-]*in|unauthori[sz]ed|forbidden|\b401\b|\b403\b)/i.test(message)) {
    code = 'OBJECT_AUTH_REQUIRED';
  }
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function decodeResult(result) {
  if (result?.structuredContent != null) return result.structuredContent;
  const text = Array.isArray(result?.content)
    ? result.content.filter((item) => item?.type === 'text' && typeof item.text === 'string').map((item) => item.text).join('\n').trim()
    : '';
  if (!text) throw new Error('Fabrik 上游未返回内容');
  try {
    return JSON.parse(text);
  } catch {
    return {text};
  }
}

async function readTool(ctx, tool, args) {
  const result = await ctx.mcp.call(tool, args);
  if (result?.isError) throw errorFromTool(result);
  const data = decodeResult(result);
  if (data == null) throw new Error('Fabrik 上游返回空结果');
  return data;
}

export async function resolve(address, _options, ctx) {
  if (address === 'api=connectors') {
    const data = await readTool(ctx, TOOL_CONNECTORS, {});
    return {type: 'api', data};
  }
  const workflow = /^workflow=([A-Za-z0-9_-]+)$/.exec(address);
  if (workflow) {
    const data = await readTool(ctx, TOOL_WORKFLOW, {workflow_id: workflow[1]});
    return {type: 'workflow', data};
  }
  throw Object.assign(new Error('未知的 Fabrik 地址'), {code: 'OBJECT_INVALID_REF'});
}
