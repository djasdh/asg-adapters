const MAX_REF_LENGTH = 16384;
const MAX_ERROR_TEXT = 300;

const SOURCES = Object.freeze({
  estimate: 'vietcodex_estimate_job_cost_582a',
  transcribe: 'vietcodex_transcribe_audio_582a',
  stems: 'vietcodex_separate_audio_stems_582a',
  video: 'vietcodex_extract_video_hardsub_srt_582a',
  pdf: 'vietcodex_extract_pdf_tables_582a'
});

function invalidRef(message = '地址格式无效') {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function decodeArgs(raw) {
  if (raw.length > MAX_REF_LENGTH) throw invalidRef('地址过长');
  let text;
  try {
    text = decodeURIComponent(raw);
  } catch {
    throw invalidRef('地址中的百分号编码无效');
  }
  let args;
  try {
    args = JSON.parse(text);
  } catch {
    throw invalidRef('地址中的参数不是有效 JSON');
  }
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    throw invalidRef('地址中的参数必须是 JSON 对象');
  }
  return args;
}

function parseRoute(address) {
  if (typeof address !== 'string' || !address || address.length > MAX_REF_LENGTH + 32) {
    throw invalidRef();
  }
  if (address.startsWith('api=')) {
    return { type: 'api', tool: SOURCES.estimate, args: decodeArgs(address.slice(4)) };
  }
  if (address.startsWith('pdf=')) {
    return { type: 'pdf', tool: SOURCES.pdf, args: decodeArgs(address.slice(4)) };
  }
  if (address.startsWith('video=')) {
    return { type: 'video', tool: SOURCES.video, args: decodeArgs(address.slice(6)) };
  }
  const match = /^audio=(transcribe|stems):(.+)$/.exec(address);
  if (match) {
    const tool = match[1] === 'transcribe' ? SOURCES.transcribe : SOURCES.stems;
    return { type: 'audio', tool, args: decodeArgs(match[2]) };
  }
  throw invalidRef('未知地址');
}

function contentText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function upstreamFailure(result) {
  const message = (contentText(result) || '上游工具返回错误').slice(0, MAX_ERROR_TEXT);
  let code = 'OBJECT_UNAVAILABLE';
  if (/401|403|unauthor|forbidden|api[_ -]?key|bearer|credit|余额|权限/i.test(message)) {
    code = 'OBJECT_AUTH_REQUIRED';
  } else if (/404|not found|不存在/i.test(message)) {
    code = 'OBJECT_NOT_FOUND';
  }
  return Object.assign(new Error(`上游读取失败：${message}`), { code });
}

function normalizeData(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  if (Array.isArray(value)) return { items: value };
  return { value };
}

function extractPayload(result) {
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return normalizeData(result.structuredContent);
  }
  const text = contentText(result).trim();
  if (!text) {
    throw Object.assign(new Error('上游未返回数据'), { code: 'OBJECT_UNAVAILABLE' });
  }
  try {
    return normalizeData(JSON.parse(text));
  } catch {
    return { text };
  }
}

async function callUpstream(ctx, tool, args) {
  const result = await ctx.mcp.call(tool, args);
  if (!result || typeof result !== 'object') {
    throw Object.assign(new Error('上游未返回有效响应'), { code: 'OBJECT_UNAVAILABLE' });
  }
  if (result.isError) throw upstreamFailure(result);
  return extractPayload(result);
}

export async function resolve(address, _options, ctx) {
  const route = parseRoute(address);
  const data = await callUpstream(ctx, route.tool, route.args);
  return { type: route.type, data };
}
