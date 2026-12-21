const ADAPTER_ID = 'cartaregistada-pt-9c625e47';

const ROUTES = {
  senders: { type: 'senders', source: 'cartaregistada_pt_remetentes' },
  letters: { type: 'letters', source: 'cartaregistada_pt_cartas' },
  batches: { type: 'batches', source: 'cartaregistada_pt_lotes' }
};

const AUTH_PATTERN = /\b401\b|\b403\b|oauth|unauthori[sz]ed|authentication required|authorization required|not authenticated|invalid_token|access token|consent required/i;

function codedError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function upstreamMessage(result) {
  const parts = Array.isArray(result.content)
    ? result.content
        .filter((item) => item && item.type === 'text' && typeof item.text === 'string')
        .map((item) => item.text)
    : [];
  return parts.join(' ').trim() || '上游工具返回错误';
}

function parseResult(result) {
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = Array.isArray(result.content)
    ? result.content.find((item) => item && item.type === 'text' && typeof item.text === 'string')?.text
    : undefined;
  if (!text) throw new Error('上游未返回可解析的 JSON 数据');
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('上游返回的文本不是 JSON');
  }
  return parsed;
}

function validateData(data) {
  if (data === null || typeof data !== 'object') {
    throw new Error('上游返回的数据不是 JSON 对象或数组');
  }
  return data;
}

async function readSource(ctx, source) {
  const result = await ctx.mcp.call(source, {});
  if (result.isError) {
    const message = upstreamMessage(result);
    if (AUTH_PATTERN.test(message)) {
      throw codedError(`需要有效的 cartaregistada.pt 账户授权：${message}`, 'OBJECT_AUTH_REQUIRED');
    }
    throw new Error(`读取 cartaregistada.pt 失败：${message}`);
  }
  return validateData(parseResult(result));
}

export async function resolve(address, { signal }, ctx) {
  const match = /^(senders|letters|batches)$/.exec(address);
  if (!match) throw codedError('未知地址', 'OBJECT_INVALID_REF');
  if (signal && signal.aborted) {
    const error = new Error('读取已取消');
    error.name = 'AbortError';
    throw error;
  }
  const route = ROUTES[match[1]];
  const data = await readSource(ctx, route.source);
  return { type: route.type, data };
}
