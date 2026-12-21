const REF_PATTERN = /^document=url=([^&]+)(?:&quality=(standard|high))?$/;
const NESTED_KEYS = ['result', 'data', 'output', 'document', 'conversion'];
const PENDING_STATES = new Set([
  'pending',
  'queued',
  'running',
  'processing',
  'in_progress',
  'accepted'
]);

function fail(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isText(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function decodeUrl(encoded) {
  try {
    return decodeURIComponent(encoded);
  } catch {
    throw fail('URL 编码无效，请对完整 URL 使用 encodeURIComponent', 'OBJECT_INVALID_REF');
  }
}

function parseProtocol(url) {
  try {
    return new URL(url).protocol;
  } catch {
    throw fail('URL 格式无效', 'OBJECT_INVALID_REF');
  }
}

function parseAddress(address) {
  const matched = REF_PATTERN.exec(address);
  if (!matched) {
    throw fail(
      '地址格式应为 document=url=<encodeURIComponent(URL)>[&quality=standard|high]',
      'OBJECT_INVALID_REF'
    );
  }
  const url = decodeUrl(matched[1]);
  const protocol = parseProtocol(url);
  if (url.length > 4096 || (protocol !== 'http:' && protocol !== 'https:')) {
    throw fail('仅支持长度不超过 4096 的公开 http(s) URL', 'OBJECT_INVALID_REF');
  }
  return {url, quality: matched[2] ?? 'standard'};
}

function contentText(response) {
  if (!Array.isArray(response?.content)) return '';
  return response.content
    .filter((part) => typeof part?.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function decodeResult(response) {
  if (response.structuredContent !== undefined && response.structuredContent !== null) {
    return response.structuredContent;
  }
  const text = contentText(response);
  if (!text) throw fail('上游未返回内容', 'OBJECT_INVALID_RESPONSE');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function upstreamFailure(tool, detail) {
  const text = detail || '未知错误';
  let code = 'UPSTREAM_ERROR';
  if (/auth|token|unauthor|401|403/i.test(text)) {
    code = 'OBJECT_AUTH_REQUIRED';
  } else if (/not found|404/i.test(text)) {
    code = 'OBJECT_NOT_FOUND';
  }
  return fail(`上游 ${tool} 调用失败：${text}`, code);
}

async function callUpstream(ctx, tool, args) {
  let response;
  try {
    response = await ctx.mcp.call(tool, args);
  } catch (error) {
    const detail = isText(error?.message) ? error.message : String(error);
    throw upstreamFailure(tool, detail);
  }
  if (!response?.isError) return decodeResult(response);
  throw upstreamFailure(tool, contentText(response));
}

function extractMarkdown(value, depth = 0) {
  if (!isRecord(value) || depth > 2) return null;
  if (typeof value.markdown === 'string') return value.markdown;
  for (const key of NESTED_KEYS) {
    const found = extractMarkdown(value[key], depth + 1);
    if (found !== null) return found;
  }
  return null;
}

function pendingJobId(payload) {
  if (!isRecord(payload) || extractMarkdown(payload) !== null) return null;
  const jobId =
    payload.jobId ??
    payload.job_id ??
    payload.job?.id ??
    payload.result?.jobId ??
    payload.result?.job_id ??
    payload.data?.jobId;
  if (typeof jobId !== 'string' || !jobId.trim()) return null;
  const status = String(
    payload.status ??
      payload.state ??
      payload.result?.status ??
      payload.result?.state ??
      payload.data?.status ??
      ''
  ).toLowerCase();
  if (status && !PENDING_STATES.has(status)) return null;
  return jobId;
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function runConversion(ctx, url, quality) {
  let payload = await callUpstream(ctx, 'toolkitfun_document_to_markdown', {
    url,
    quality,
    waitForResult: true,
    timeoutMs: 25000
  });

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const jobId = pendingJobId(payload);
    if (!jobId) return payload;
    await delay(1000);
    payload = await callUpstream(ctx, 'toolkitfun_document_to_markdown_status', {jobId});
  }

  const remainingJobId = pendingJobId(payload);
  if (remainingJobId) {
    throw fail(`转换任务 ${remainingJobId} 仍在处理中，请稍后重试`, 'OBJECT_PENDING');
  }
  return payload;
}

function rawDocument(text) {
  if (!isText(text)) throw fail('上游返回空的 Markdown', 'OBJECT_INVALID_RESPONSE');
  return {markdown: text};
}

function normalizeDocument(payload) {
  if (typeof payload === 'string') return rawDocument(payload);
  if (!isRecord(payload)) {
    throw fail('上游返回的文档结果不是对象或 Markdown 文本', 'OBJECT_INVALID_RESPONSE');
  }
  const markdown = extractMarkdown(payload);
  if (!isText(markdown)) {
    throw fail('上游未返回有效的 Markdown 内容', 'OBJECT_INVALID_RESPONSE');
  }
  return {...payload, markdown};
}

export async function resolve(address, _options, ctx) {
  const {url, quality} = parseAddress(address);
  const payload = await runConversion(ctx, url, quality);
  return {type: 'document', data: normalizeDocument(payload)};
}
