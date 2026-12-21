const OBJECTS = {
  log: { sourceKey: 'edgebook_log_get', label: '交易日志' },
  note: { sourceKey: 'edgebook_note_get', label: '笔记' },
  review: { sourceKey: 'edgebook_review_get', label: '复盘' },
  screenshot: { sourceKey: 'edgebook_screenshot_get', label: '截图' },
};

function fail(code, message, cause) {
  const error = new Error(message);
  error.code = code;
  if (cause !== undefined) error.cause = cause;
  return error;
}

function parseAddress(address) {
  if (typeof address !== 'string') {
    throw fail('OBJECT_INVALID_REF', '对象地址必须是字符串');
  }
  const match = /^(log|note|review|screenshot)=(.+)$/.exec(address);
  if (!match) {
    throw fail('OBJECT_INVALID_REF', '地址格式应为 <type>=<id>，type 只能是 log、note、review 或 screenshot');
  }
  const type = match[1];
  let id;
  try {
    id = decodeURIComponent(match[2]);
  } catch (cause) {
    throw fail('OBJECT_INVALID_REF', '对象 ID 的 URL 编码无效', cause);
  }
  if (!id || id.trim() !== id || id.length > 512 || /[\u0000-\u001f\u007f]/.test(id)) {
    throw fail('OBJECT_INVALID_REF', '对象 ID 为空、过长或包含控制字符');
  }
  return { type, id };
}

function textOf(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter((item) => item && item.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n');
}

function mapUpstreamError(result) {
  const raw = textOf(result).trim();
  const message = (raw || '上游工具返回错误').slice(0, 500);
  if (/unauthori[sz]ed|forbidden|authentication|authorization|\bauth\b|401|403|token|credential|login|sign in/i.test(message)) {
    return fail('OBJECT_AUTH_REQUIRED', `上游需要授权：${message}`);
  }
  if (/not[\s_-]*found|\b404\b|\bno\s+\w+(?:\s+\w+){0,4}\s+found\b|does not exist|doesn't exist/i.test(message)) {
    return fail('OBJECT_NOT_FOUND', `对象不存在：${message}`);
  }
  return fail('OBJECT_UPSTREAM_ERROR', `上游读取失败：${message}`);
}

function parseJsonText(text, message) {
  try {
    return JSON.parse(text);
  } catch (cause) {
    throw fail('OBJECT_UPSTREAM_ERROR', message, cause);
  }
}

function parsePayload(result) {
  const structured = result.structuredContent;
  if (structured !== undefined && structured !== null) {
    return typeof structured === 'string'
      ? parseJsonText(structured, '上游 structuredContent 不是合法 JSON')
      : structured;
  }
  const text = textOf(result).trim();
  if (!text) {
    throw fail('OBJECT_UPSTREAM_ERROR', '上游未返回可解析的数据');
  }
  return parseJsonText(text, '上游返回的文本不是合法 JSON');
}

function ensureObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw fail('OBJECT_UPSTREAM_ERROR', `上游返回的${label}不是 JSON 对象`);
  }
  return value;
}

async function callRead(ctx, sourceKey, id) {
  if (!ctx || !ctx.mcp || typeof ctx.mcp.call !== 'function') {
    throw fail('OBJECT_UPSTREAM_ERROR', '运行环境未提供 ctx.mcp.call');
  }
  let result;
  try {
    result = await ctx.mcp.call(sourceKey, { id });
  } catch (cause) {
    const detail = cause && cause.message ? cause.message : '未知错误';
    throw fail('OBJECT_UPSTREAM_ERROR', `调用上游工具 ${sourceKey} 失败：${detail}`, cause);
  }
  if (!result || typeof result !== 'object') {
    throw fail('OBJECT_UPSTREAM_ERROR', '上游未返回 MCP 结果对象');
  }
  if (result.isError) {
    throw mapUpstreamError(result);
  }
  return parsePayload(result);
}

export async function resolve(address, options, ctx) {
  const { type, id } = parseAddress(address);
  const object = OBJECTS[type];
  const payload = await callRead(ctx, object.sourceKey, id);
  return { type, data: ensureObject(payload, object.label) };
}
