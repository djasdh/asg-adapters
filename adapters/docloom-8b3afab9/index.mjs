const ADAPTER_ID = 'docloom-8b3afab9';
const PDF_SOURCE = 'docloom_8b3afab9_pdf';
const TABLE_SOURCE = 'docloom_8b3afab9_table';

function adapterError(message, code) {
  const err = new Error(message);
  if (code) err.code = code;
  return err;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function decodeRawUrl(raw) {
  if (/^https?:\/\//i.test(raw)) return raw;
  try {
    return decodeURIComponent(raw);
  } catch {
    throw adapterError('URL 编码无效', 'OBJECT_INVALID_REF');
  }
}

function parseAddress(address) {
  const match = /^(pdf|table)=(.+)$/.exec(String(address ?? '').trim());
  if (!match) throw adapterError('未知地址，应为 pdf=<URL> 或 table=<URL>', 'OBJECT_INVALID_REF');

  let parsed;
  try {
    parsed = new URL(decodeRawUrl(match[2]));
  } catch (err) {
    if (err.code) throw err;
    throw adapterError('地址中的 URL 无效', 'OBJECT_INVALID_REF');
  }
  if (!/^https?:$/.test(parsed.protocol)) {
    throw adapterError('仅支持 http 或 https URL', 'OBJECT_INVALID_REF');
  }
  return { type: match[1], url: parsed.href };
}

function resultText(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  return blocks
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n');
}

function upstreamError(result) {
  const message = resultText(result) || '上游返回错误';
  if (/401|403|unauthor|forbidden|api[ _-]?key|bearer|token/i.test(message)) {
    return adapterError(`需要 DocLoom API 凭据：${message}`, 'OBJECT_AUTH_REQUIRED');
  }
  if (/404|not found|no such/i.test(message)) {
    return adapterError(`上游未找到资源：${message}`, 'OBJECT_NOT_FOUND');
  }
  return adapterError(`上游读取失败：${message}`);
}

function payloadFromResult(result) {
  if (result?.structuredContent !== undefined && result?.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = resultText(result);
  if (!text) throw adapterError('上游未返回内容');
  try {
    const parsed = JSON.parse(text);
    if (parsed !== null && typeof parsed === 'object') return parsed;
  } catch {
    // 非 JSON 文本按原始内容处理。
  }
  return text;
}

function presentPayload(value, type, url) {
  if (isObject(value)) return value;
  if (type === 'pdf') return { url, markdown: value };
  return { url, tables: value };
}

async function readDocument(source, url, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(source, { url });
  } catch (err) {
    throw adapterError(`上游调用失败：${err?.message ?? String(err)}`);
  }
  if (result?.isError) throw upstreamError(result);
  return payloadFromResult(result);
}

export async function resolve(address, _options, ctx) {
  const { type, url } = parseAddress(address);
  const source = type === 'pdf' ? PDF_SOURCE : TABLE_SOURCE;
  const value = await readDocument(source, url, ctx);
  const data = presentPayload(value, type, url);

  if (type === 'table') {
    return {
      type,
      data,
      links: {
        document: {
          ref: `${ADAPTER_ID}@pdf=${url}`,
          text: '表格所属的 PDF 文档'
        }
      }
    };
  }
  return { type, data };
}
