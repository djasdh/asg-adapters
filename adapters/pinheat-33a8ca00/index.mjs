const REF_PATTERN = /^map=([A-Za-z0-9_-]+)$/;

function codedError(message) {
  const code = classify(message);
  const error = new Error(`PinHeat 读取失败: ${message}`);
  if (code) error.code = code;
  return error;
}

function classify(message) {
  if (/unauthor|forbidden|api key|sign in|\b401\b|\b403\b/i.test(message)) return 'OBJECT_AUTH_REQUIRED';
  if (/not found|no such|\b404\b|unknown scan/i.test(message)) return 'OBJECT_NOT_FOUND';
  return null;
}

function normalizeError(error) {
  if (error && typeof error.code === 'string' && error.code.startsWith('OBJECT_')) return error;
  const message = error instanceof Error ? error.message : String(error);
  return codedError(message || '未知上游错误');
}

function upstreamText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function requireObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('PinHeat 返回的扫描数据不是对象');
  }
  return value;
}

function parseScan(result) {
  if (result && result.structuredContent !== undefined && result.structuredContent !== null) {
    return requireObject(result.structuredContent);
  }
  const text = upstreamText(result);
  if (!text) throw new Error('PinHeat 返回了空响应');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('PinHeat 返回的扫描数据不是合法 JSON');
  }
  return requireObject(data);
}

export async function resolve(address, context, ctx) {
  const match = REF_PATTERN.exec(address);
  if (!match) {
    throw Object.assign(new Error('未知地址，应为 map=<scanId>'), { code: 'OBJECT_INVALID_REF' });
  }

  let result;
  try {
    result = await ctx.mcp.call('get_scan', { id: match[1] });
  } catch (error) {
    throw normalizeError(error);
  }

  if (result && result.isError) {
    throw normalizeError(new Error(upstreamText(result) || '上游 get_scan 返回错误'));
  }

  return { type: 'map', data: parseScan(result) };
}
