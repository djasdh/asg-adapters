const ADAPTER_ID = 'structmint-automation-fonts-sitemap-cae3cf35';
const OBJECT_TYPE = 'workflow';
const REF_PATTERN = /^workflow=([A-Za-z0-9_-]{6,64})$/;
const TOOL_NAME = 'structmint_read_run';

function adapterError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function extractText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const part = content.find((item) => item?.type === 'text' && typeof item.text === 'string');
  return part ? part.text : '';
}

function classifyUpstream(message) {
  const text = String(message || '');
  if (/unauthor|forbidden|invalid\s+(api\s+)?token|missing\s+(api\s+)?token|401|403|authorization/i.test(text)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/not\s*found|does\s+not\s+exist|no\s+such\s+run|404/i.test(text)) {
    return 'OBJECT_NOT_FOUND';
  }
  return 'OBJECT_UPSTREAM_ERROR';
}

function upstreamError(message) {
  const code = classifyUpstream(message);
  const clean = String(message || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  if (code === 'OBJECT_AUTH_REQUIRED') {
    return adapterError('读取运行记录需要有效的 Apify 凭据', code);
  }
  if (code === 'OBJECT_NOT_FOUND') {
    return adapterError('未找到对应运行记录', code);
  }
  return adapterError(clean ? `上游读取失败：${clean}` : '上游读取失败', code);
}

function parsePayload(result) {
  if (result?.structuredContent !== undefined) return result.structuredContent;
  const text = extractText(result);
  if (!text) throw adapterError('上游未返回可解析的运行记录', 'OBJECT_INVALID_RESPONSE');
  try {
    return JSON.parse(text);
  } catch {
    throw adapterError('上游返回内容不是结构化对象', 'OBJECT_INVALID_RESPONSE');
  }
}

export async function resolve(address, _options, ctx) {
  const match = REF_PATTERN.exec(String(address ?? ''));
  if (!match) {
    throw adapterError(`${ADAPTER_ID} 地址应形如 workflow=<runId>`, 'OBJECT_INVALID_REF');
  }

  let result;
  try {
    result = await ctx.mcp.call(TOOL_NAME, { runId: match[1] });
  } catch (error) {
    throw upstreamError(error?.message ?? String(error));
  }
  if (result?.isError) {
    throw upstreamError(extractText(result) || '上游工具返回错误');
  }

  const data = parsePayload(result);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw adapterError('上游运行记录不是对象', 'OBJECT_INVALID_RESPONSE');
  }
  return { type: OBJECT_TYPE, data };
}
