const TOOL_NAME = 'convert_to_markdown';
const MARKDOWN_KEYS = ['markdown', 'text', 'content', 'result', 'output'];
const AUTH_PATTERN =
  /unauthori[sz]ed|forbidden|authentication|authorization|bearer|api[ _-]?key|api[ _-]?token|\b401\b|\b403\b/i;
const NOT_FOUND_PATTERN =
  /not found|no such|does not exist|failed to fetch|\b404\b|enotfound/i;

function failure(code, message, cause) {
  const error = new Error(message);
  error.code = code;
  if (cause !== undefined) error.cause = cause;
  return error;
}

function classifyFailure(message) {
  if (AUTH_PATTERN.test(message)) return 'OBJECT_AUTH_REQUIRED';
  if (NOT_FOUND_PATTERN.test(message)) return 'OBJECT_NOT_FOUND';
  return 'OBJECT_READ_FAILED';
}

function parseDocumentRef(address) {
  const match = /^document=(.+)$/.exec(address);
  if (!match) {
    throw failure(
      'OBJECT_INVALID_REF',
      '文档地址应为 document=<URL 编码的 http/https URI>',
    );
  }

  let uri;
  try {
    uri = decodeURIComponent(match[1]);
  } catch (error) {
    throw failure('OBJECT_INVALID_REF', '文档地址中的 URI 编码无效', error);
  }

  let parsed;
  try {
    parsed = new URL(uri);
  } catch (error) {
    throw failure('OBJECT_INVALID_REF', '文档地址不是合法的绝对 URI', error);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw failure('OBJECT_INVALID_REF', '仅支持 http 或 https 文档 URI');
  }
  return parsed.href;
}

function markdownField(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return '';
  for (const key of MARKDOWN_KEYS) {
    if (typeof value[key] === 'string' && value[key].trim()) {
      return value[key];
    }
  }
  return '';
}

function textContent(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter(
      (block) => block?.type === 'text' && typeof block.text === 'string',
    )
    .map((block) => block.text)
    .join('\n');
}

function unwrapJson(text) {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return '';

  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return '';
  }

  if (typeof parsed === 'string') return parsed;
  if (Array.isArray(parsed)) {
    return parsed.map(markdownField).filter(Boolean).join('\n\n');
  }
  return markdownField(parsed);
}

function extractMarkdown(result) {
  const structured = result?.structuredContent;
  let raw =
    typeof structured === 'string' ? structured : markdownField(structured);
  if (!raw.trim()) raw = textContent(result);
  if (!raw.trim()) {
    throw failure('OBJECT_READ_FAILED', '上游未返回 Markdown 内容');
  }

  const markdown = (unwrapJson(raw) || raw).trim();
  if (!markdown) {
    throw failure('OBJECT_READ_FAILED', '上游返回的 Markdown 内容为空');
  }
  return markdown;
}

function resultFailure(result) {
  const message = (textContent(result) || '上游转换工具返回错误').trim();
  return failure(classifyFailure(message), message);
}

function callFailure(error) {
  const message = error?.message || '上游 MCP 调用失败';
  return failure(classifyFailure(message), message, error);
}

export async function resolve(address, options = {}, ctx) {
  const uri = parseDocumentRef(address);

  let result;
  try {
    result = await ctx.mcp.call(
      TOOL_NAME,
      { uri },
      { signal: options.signal },
    );
  } catch (error) {
    throw callFailure(error);
  }

  if (result?.isError) throw resultFailure(result);

  return {
    type: 'document',
    data: {
      uri,
      markdown: extractMarkdown(result),
    },
  };
}
