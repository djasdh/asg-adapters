const ADAPTER_ID = 'clipswarm-clipswarm-ai-b3c21772';
const LIST_JOBS_TOOL = 'clipswarm_list_jobs';
const JOBS_ADDRESS = 'jobs';

function adapterError(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function contentText(result) {
  if (!Array.isArray(result?.content)) return '';
  const part = result.content.find(
    (item) => item?.type === 'text' && typeof item.text === 'string'
  );
  return part ? part.text.trim() : '';
}

function isAuthMessage(message) {
  return /api[\s_-]?key|unauthor|authentication|credential|oauth|invalid token|401|403|forbidden/i.test(message);
}

function upstreamError(message) {
  const text = String(message || 'ClipSwarm 上游调用失败').trim();
  const code = isAuthMessage(text) ? 'OBJECT_AUTH_REQUIRED' : undefined;
  return adapterError(text, code);
}

function decodeResult(result) {
  if (result?.structuredContent !== undefined && result?.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = contentText(result);
  if (!text) {
    throw adapterError('ClipSwarm 返回了空内容', 'OBJECT_INVALID_RESPONSE');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw adapterError('ClipSwarm 返回内容不是有效 JSON', 'OBJECT_INVALID_RESPONSE');
  }
}

async function readJobs(ctx) {
  let result;
  try {
    result = await ctx.mcp.call(LIST_JOBS_TOOL, {});
  } catch (error) {
    throw upstreamError(error?.message);
  }
  if (result?.isError) {
    throw upstreamError(contentText(result));
  }
  return decodeResult(result);
}

export async function resolve(address, _options, ctx) {
  if (address !== JOBS_ADDRESS) {
    throw adapterError(`未知地址：${address}`, 'OBJECT_INVALID_REF');
  }
  const data = await readJobs(ctx);
  if (data === null || typeof data !== 'object') {
    throw adapterError('ClipSwarm 任务列表格式不符合预期', 'OBJECT_INVALID_RESPONSE');
  }
  return { type: 'jobs', data };
}
