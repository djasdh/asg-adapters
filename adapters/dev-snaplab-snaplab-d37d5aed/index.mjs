const SOURCE = Object.freeze({
  screenshot: 'dev_snaplab_screenshot',
  pdf: 'dev_snaplab_pdf',
  image: 'dev_snaplab_html_to_image',
  usage: 'dev_snaplab_usage',
});

const AUTH_MESSAGE = '需要有效的 SnapLab API Key，请求头值应为 Bearer sk_...';

function adapterError(code, message, cause) {
  const error = new Error(message);
  error.code = code;
  if (cause) error.cause = cause;
  return error;
}

function invalidRef(message = '对象地址格式无效') {
  return adapterError('OBJECT_INVALID_REF', message);
}

function decodeComponent(value) {
  try {
    return decodeURIComponent(value);
  } catch (error) {
    throw adapterError('OBJECT_INVALID_REF', '地址中的百分号编码无效', error);
  }
}

function parseHttpUrl(raw) {
  const text = /^https?:\/\//i.test(raw) ? raw : decodeComponent(raw);
  let url;
  try {
    url = new URL(text);
  } catch (error) {
    throw adapterError('OBJECT_INVALID_REF', '目标网页 URL 无效', error);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw invalidRef('仅支持 HTTP(S) 网页 URL');
  }
  return url.href;
}

function isAuthFailure(error) {
  const status = Number(error?.status ?? error?.statusCode ?? error?.response?.status);
  if (status === 401 || status === 403) return true;
  const code = String(error?.code ?? '').toUpperCase();
  if (['UNAUTHORIZED', 'AUTH_REQUIRED', 'FORBIDDEN', 'HTTP_401', 'HTTP_403'].includes(code)) {
    return true;
  }
  return /unauthori[sz]ed|invalid api key|missing api key|api[_ -]?key|bearer|authorization/i.test(
    String(error?.message ?? ''),
  );
}

function contentToText(content) {
  if (!Array.isArray(content)) return '';
  return content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function parseToolData(result) {
  const structured = result.structuredContent;
  if (structured && typeof structured === 'object') {
    return Array.isArray(structured) ? { items: structured } : structured;
  }

  const content = Array.isArray(result.content) ? result.content : [];
  if (content.length === 0) {
    throw adapterError('OBJECT_UPSTREAM_ERROR', '上游工具未返回可用内容');
  }

  const onlyText = content.every(
    (part) => part && part.type === 'text' && typeof part.text === 'string',
  );
  if (onlyText) {
    const text = content.map((part) => part.text).join('\n').trim();
    if (text) {
      try {
        const parsed = JSON.parse(text);
        if (Array.isArray(parsed)) return { items: parsed };
        if (parsed && typeof parsed === 'object') return parsed;
        return { value: parsed };
      } catch {
        // 非 JSON 文本按原始 MCP content 返回。
      }
    }
  }

  return { content };
}

function throwToolError(result) {
  const message = contentToText(result?.content) || '上游工具返回错误';
  if (isAuthFailure({ message })) {
    throw adapterError('OBJECT_AUTH_REQUIRED', AUTH_MESSAGE);
  }
  throw adapterError('OBJECT_UPSTREAM_ERROR', message);
}

async function callTool(source, args, signal, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(source, args, signal ? { signal } : undefined);
  } catch (error) {
    if (isAuthFailure(error)) {
      throw adapterError('OBJECT_AUTH_REQUIRED', AUTH_MESSAGE, error);
    }
    const detail = error?.message || String(error);
    throw adapterError('OBJECT_UPSTREAM_ERROR', `调用上游 ${source} 失败：${detail}`, error);
  }

  if (!result || result.isError) throwToolError(result);
  return parseToolData(result);
}

async function fetchScreenshot(raw, signal, ctx) {
  const url = parseHttpUrl(raw);
  const data = await callTool(SOURCE.screenshot, { url }, signal, ctx);
  return { type: 'screenshot', data };
}

async function fetchPdf(raw, signal, ctx) {
  const url = parseHttpUrl(raw);
  const data = await callTool(SOURCE.pdf, { url }, signal, ctx);
  return { type: 'pdf', data };
}

async function fetchImage(raw, signal, ctx) {
  const html = decodeComponent(raw).trim();
  if (!html) throw invalidRef('HTML 内容不能为空');
  const data = await callTool(SOURCE.image, { html }, signal, ctx);
  return { type: 'image', data };
}

async function fetchUsage(raw, signal, ctx) {
  if (raw !== 'current') throw invalidRef('usage 仅支持 usage=current');
  const data = await callTool(SOURCE.usage, {}, signal, ctx);
  return { type: 'usage', data };
}

export async function resolve(address, options, ctx) {
  if (typeof address !== 'string') throw invalidRef();
  const separator = address.indexOf('=');
  if (separator <= 0) throw invalidRef();

  const type = address.slice(0, separator);
  const raw = address.slice(separator + 1);
  const signal = options?.signal;

  if (type === 'screenshot') return fetchScreenshot(raw, signal, ctx);
  if (type === 'pdf') return fetchPdf(raw, signal, ctx);
  if (type === 'image') return fetchImage(raw, signal, ctx);
  if (type === 'usage') return fetchUsage(raw, signal, ctx);
  throw invalidRef(`不支持的对象类型：${type}`);
}
