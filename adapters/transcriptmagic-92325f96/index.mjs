const ADAPTER_ID = 'transcriptmagic-92325f96';
const PENDING_STATES = new Set([
  'queued',
  'pending',
  'processing',
  'running',
  'in_progress',
  'transcribing',
  'started'
]);
const FAILED_STATES = new Set([
  'failed',
  'error',
  'cancelled',
  'canceled',
  'timeout'
]);
const AUTH_RE = /oauth|unauthor|forbidden|authentication|sign[ -]?in|login required|401|403/i;
const NOT_FOUND_RE = /not found|404|private|unavailable|age[- ]restricted/i;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function invalidRef() {
  return fail(
    'OBJECT_INVALID_REF',
    '地址必须形如 transcript=<经 encodeURIComponent 编码的 http(s) 链接>'
  );
}

function parseAddress(address) {
  const match = /^transcript=(.+)$/.exec(typeof address === 'string' ? address : '');
  if (!match) throw invalidRef();
  let url;
  try {
    url = decodeURIComponent(match[1]);
  } catch {
    throw invalidRef();
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw invalidRef();
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw invalidRef();
  return url;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function textOf(result) {
  const content = result && Array.isArray(result.content) ? result.content : [];
  let output = '';
  for (const part of content) {
    if (part && part.type === 'text' && typeof part.text === 'string') {
      output += (output ? '\n' : '') + part.text;
    }
  }
  return output.trim();
}

function parseJsonObject(text) {
  try {
    const value = JSON.parse(text);
    return isObject(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function unwrap(result) {
  const structured = result?.structuredContent;
  if (isObject(structured) && Object.keys(structured).length > 0) return structured;
  const text = textOf(result);
  if (!text) throw fail('OBJECT_UPSTREAM_ERROR', '上游未返回内容');
  const parsed = parseJsonObject(text);
  return parsed ?? text;
}

function textField(payload) {
  if (typeof payload === 'string') return payload;
  if (!isObject(payload)) return undefined;
  for (const key of ['transcript', 'text', 'content']) {
    const value = payload[key];
    if (typeof value === 'string' && value.length > 0) return value;
  }
  return undefined;
}

function normalizeTranscript(payload, sourceUrl) {
  const body = textField(payload);
  if (!isObject(payload)) {
    if (typeof payload !== 'string') {
      throw fail('OBJECT_UPSTREAM_ERROR', '上游返回了无法识别的转录结果');
    }
    return { source_url: sourceUrl, transcript: payload };
  }
  const data = { ...payload, source_url: sourceUrl };
  if (typeof body === 'string' && typeof data.transcript !== 'string') {
    data.transcript = body;
  }
  return data;
}

function errorText(err) {
  if (typeof err === 'string') return err;
  if (!isObject(err)) return '';
  const code = err.code ? String(err.code) : '';
  const message = err.message ? String(err.message) : '';
  return [code, message].filter(Boolean).join(': ');
}

function errorDetail(result, payload) {
  const err = isObject(payload) ? payload.error : undefined;
  const fromPayload = errorText(err);
  if (fromPayload) return fromPayload;
  return textOf(result) || '未知错误';
}

function classify(detail) {
  const text = String(detail || '未知错误').slice(0, 500);
  if (AUTH_RE.test(text)) {
    return fail('OBJECT_AUTH_REQUIRED', '需要登录 TranscriptMagic，或访问令牌缺失/失效');
  }
  if (NOT_FOUND_RE.test(text)) {
    return fail('OBJECT_NOT_FOUND', `无法读取该公开内容：${text}`);
  }
  return fail('OBJECT_UPSTREAM_ERROR', `TranscriptMagic 调用失败：${text}`);
}

function jobIdOf(payload) {
  if (!isObject(payload)) return undefined;
  const value = payload.job_id ?? payload.jobId;
  if (typeof value === 'string' && value) return value;
  if (typeof value === 'number') return String(value);
  return undefined;
}

function stateOf(payload) {
  if (isObject(payload) && typeof payload.status === 'string') {
    return payload.status.trim().toLowerCase().replace(/[\s-]+/g, '_');
  }
  if (typeof payload !== 'string') return '';
  const match = /^\s*(queued|pending|processing|running|in[ _-]?progress)\b/i.exec(payload);
  if (!match) return '';
  return match[1].trim().toLowerCase().replace(/[\s-]+/g, '_');
}

function isFailedState(state) {
  return FAILED_STATES.has(state);
}

function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(fail('OBJECT_CANCELLED', '已取消'));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(fail('OBJECT_CANCELLED', '已取消'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function callTool(ctx, name, args, signal) {
  const result = await ctx.mcp.call(name, args, { signal });
  if (!result?.isError) return unwrap(result);
  let payload;
  try {
    payload = unwrap(result);
  } catch {
    payload = undefined;
  }
  throw classify(errorDetail(result, payload));
}

async function waitForJob(jobId, sourceUrl, signal, ctx) {
  const attempts = 30;
  const interval = 4000;
  for (let i = 0; i < attempts; i += 1) {
    await delay(i === 0 ? 1500 : interval, signal);
    const payload = await callTool(
      ctx,
      'transcriptmagic_job_status',
      { job_id: jobId },
      signal
    );
    const state = stateOf(payload);
    if (isFailedState(state)) {
      throw fail('OBJECT_UPSTREAM_ERROR', `转录任务失败：${state}`);
    }
    if (PENDING_STATES.has(state)) continue;
    const data = normalizeTranscript(payload, sourceUrl);
    if (typeof data.transcript === 'string') return data;
    if (!state) return data;
    throw fail('OBJECT_UPSTREAM_ERROR', `转录任务状态为 ${state}，但未返回转录正文`);
  }
  throw fail('OBJECT_TIMEOUT', '转录任务在等待时间内未完成，请稍后重试');
}

export async function resolve(address, { signal }, ctx) {
  const url = parseAddress(address);
  const first = await callTool(ctx, 'transcriptmagic_transcribe', { url }, signal);
  const jobId = jobIdOf(first);
  const data = jobId
    ? await waitForJob(jobId, url, signal, ctx)
    : normalizeTranscript(first, url);
  return { type: 'transcript', data };
}
