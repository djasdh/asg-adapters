const CAPTURE_SOURCE = 'screenshot_scout_7ee4_capture';
const MARKDOWN_SOURCE = 'screenshot_scout_7ee4_markdown';

const CAPTURE_FORMATS = {
  screenshot: 'jpg',
  image: 'png',
  pdf: 'pdf',
};

const REF_PATTERN = /^([a-z]+)=((?:https?%3A%2F%2F|https?:\/\/)[^\s]+)$/i;

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function decodeTarget(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw fail('目标地址不是有效的 URL 编码', 'OBJECT_INVALID_REF');
  }
}

function validateUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw fail('目标不是有效的网页地址', 'OBJECT_INVALID_REF');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw fail('仅支持 http 或 https 网页地址', 'OBJECT_INVALID_REF');
  }
  return url.href;
}

function parseRef(address) {
  const match = REF_PATTERN.exec(address);
  if (!match) {
    throw fail('无法识别的 Screenshot Scout 地址', 'OBJECT_INVALID_REF');
  }
  const type = match[1].toLowerCase();
  if (type !== 'webpage' && !Object.hasOwn(CAPTURE_FORMATS, type)) {
    throw fail(`不支持的对象类型：${type}`, 'OBJECT_INVALID_REF');
  }
  return { type, url: validateUrl(decodeTarget(match[2])) };
}

function textParts(result, separator) {
  const content = Array.isArray(result.content) ? result.content : [];
  return content
    .filter((item) => item?.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join(separator);
}

function parseCapture(result) {
  if (isRecord(result.structuredContent)) {
    return result.structuredContent;
  }
  const text = textParts(result, '\n').trim();
  if (!text) {
    throw fail('上游未返回捕获结果', 'OBJECT_UPSTREAM_ERROR');
  }
  try {
    const parsed = JSON.parse(text);
    return isRecord(parsed) ? parsed : { value: parsed };
  } catch {
    // 上游也可能以纯文本返回临时结果地址或说明。
  }
  if (/^https?:\/\/\S+$/.test(text)) {
    return { resultUrl: text };
  }
  return { text };
}

function captureData(url, format, result) {
  return {
    url,
    format,
    mode: 'url_only',
    capture: parseCapture(result),
  };
}

function webpageData(url, result) {
  const structured = result.structuredContent;
  let markdown = textParts(result, '');
  if (!markdown && isRecord(structured) && typeof structured.markdown === 'string') {
    markdown = structured.markdown;
  }
  if (!markdown) {
    throw fail('上游未返回网页 Markdown 内容', 'OBJECT_UPSTREAM_ERROR');
  }
  const data = { url, markdown };
  if (isRecord(structured) && Object.keys(structured).length > 0) {
    data.metadata = structured;
  }
  return data;
}

function failureFromText(text) {
  const detail = text.replace(/\s+/g, ' ').trim().slice(0, 240);
  let code = 'OBJECT_UPSTREAM_ERROR';
  if (/unauthor|forbidden|access key|api key|credential|401|403/i.test(detail)) {
    code = 'OBJECT_AUTH_REQUIRED';
  } else if (/not found|404|no such|enotfound/i.test(detail)) {
    code = 'OBJECT_NOT_FOUND';
  }
  const suffix = detail ? `：${detail}` : '';
  return fail(`Screenshot Scout 调用失败${suffix}`, code);
}

export async function resolve(address, _options, ctx) {
  const target = parseRef(address);
  const isWebpage = target.type === 'webpage';
  const args = isWebpage
    ? { url: target.url }
    : {
        url: target.url,
        format: CAPTURE_FORMATS[target.type],
        resultMode: 'url_only',
      };
  const source = isWebpage ? MARKDOWN_SOURCE : CAPTURE_SOURCE;
  const result = await ctx.mcp.call(source, args);
  if (result.isError) {
    throw failureFromText(textParts(result, ' '));
  }
  const data = isWebpage
    ? webpageData(target.url, result)
    : captureData(target.url, args.format, result);
  return { type: target.type, data };
}
