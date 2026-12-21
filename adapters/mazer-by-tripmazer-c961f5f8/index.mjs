const JOB_REF = /^job=(job_[A-Za-z0-9._~-]+)$/;
const JOB_ID = /^job_[A-Za-z0-9._~-]+$/;
const JOB_STATUSES = new Set(['queued', 'running', 'succeeded', 'failed']);
const AUTH_PATTERN = /(^|\b)(401|403)(\b|$)|unauthori[sz]ed|forbidden|authentication|authorization|api[ _-]?key|oauth|bearer|token/;
const NOT_FOUND_PATTERN = /(^|\b)404(\b|$)|not[ _-]?found|no such job/;

function adapterError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function clip(value, max = 400) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function upstreamFailure(message, fallback) {
  const text = clip(message) || fallback;
  const lower = text.toLowerCase();
  if (AUTH_PATTERN.test(lower)) {
    return adapterError('OBJECT_AUTH_REQUIRED', `TripMazer 需要有效凭据：${text}`);
  }
  if (NOT_FOUND_PATTERN.test(lower)) {
    return adapterError('OBJECT_NOT_FOUND', `TripMazer 作业不存在：${text}`);
  }
  return adapterError('OBJECT_READ_FAILED', `TripMazer 读取作业失败：${text}`);
}

function textContent(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  return blocks
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n');
}

function decodePayload(result) {
  const structured = result.structuredContent;
  if (structured !== undefined && structured !== null) {
    if (typeof structured !== 'object' || Array.isArray(structured)) {
      throw adapterError('OBJECT_READ_FAILED', 'TripMazer 返回了无法识别的结构化数据');
    }
    return structured;
  }
  const text = textContent(result);
  if (!text) {
    throw adapterError('OBJECT_READ_FAILED', 'TripMazer 返回了空响应');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw adapterError('OBJECT_READ_FAILED', 'TripMazer 返回的文本不是合法 JSON');
  }
}

function assertJob(data, requestedId) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw adapterError('OBJECT_READ_FAILED', 'TripMazer 作业响应不是对象');
  }
  if (typeof data.job_id !== 'string' || !JOB_ID.test(data.job_id)) {
    throw adapterError('OBJECT_READ_FAILED', 'TripMazer 作业响应缺少合法的 job_id');
  }
  if (data.job_id !== requestedId) {
    throw adapterError(
      'OBJECT_READ_FAILED',
      `TripMazer 返回了不匹配的作业 ID：${clip(data.job_id, 120)}`
    );
  }
  if (typeof data.kind !== 'string' || data.kind.length === 0) {
    throw adapterError('OBJECT_READ_FAILED', 'TripMazer 作业响应缺少 kind');
  }
  if (typeof data.status !== 'string' || !JOB_STATUSES.has(data.status)) {
    throw adapterError(
      'OBJECT_READ_FAILED',
      `TripMazer 作业响应包含未知状态：${clip(data.status, 80)}`
    );
  }
  return data;
}

export async function resolve(address, options, ctx) {
  const match = JOB_REF.exec(address);
  if (!match) {
    throw adapterError(
      'OBJECT_INVALID_REF',
      `无法识别的作业地址；应为 job=<job_id>，实际为 ${clip(address, 120)}`
    );
  }
  const jobId = match[1];
  let result;
  try {
    result = await ctx.mcp.call('job_status', { job_id: jobId });
  } catch (error) {
    if (error && error.name === 'AbortError') {
      throw error;
    }
    throw upstreamFailure(error?.message, 'MCP 调用异常');
  }
  if (!result || typeof result !== 'object') {
    throw adapterError('OBJECT_READ_FAILED', 'TripMazer 未返回 MCP 结果');
  }
  if (result.isError) {
    throw upstreamFailure(textContent(result), '上游工具返回错误');
  }
  const job = assertJob(decodePayload(result), jobId);
  return { type: 'job', data: job };
}
