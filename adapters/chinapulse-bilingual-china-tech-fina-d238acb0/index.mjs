const ADAPTER_ID = 'chinapulse-bilingual-china-tech-fina-d238acb0';
const TOOL_NAME = 'get_china_pulse';
const ALLOWED = {
  news: new Set(['finance', 'tech', 'dev']),
  trend: new Set(['trending']),
};

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function parseAddress(address) {
  const match = /^(news|trend)=([a-z]+)$/.exec(String(address));
  const type = match?.[1];
  const category = match?.[2];
  if (!type || !ALLOWED[type]?.has(category)) {
    throw fail('未知或不受支持的地址', 'OBJECT_INVALID_REF');
  }
  return { type, category };
}

function extractText(result) {
  if (!Array.isArray(result.content)) return '';
  return result.content
    .filter((item) => typeof item?.text === 'string')
    .map((item) => item.text)
    .join('\n')
    .trim();
}

function resultMessage(result) {
  const text = extractText(result);
  return text || '上游工具返回错误';
}

function isAuthMessage(message) {
  return /unauthor|forbidden|api[-_ ]?key|401|403/i.test(message);
}

function parseText(text) {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function isUsefulPayload(value) {
  if (typeof value === 'string') return value.length > 0;
  return value !== null && typeof value === 'object';
}

function unwrap(result) {
  if (!result) throw fail('上游未返回结果', 'UPSTREAM_EMPTY_RESPONSE');
  if (result.isError) {
    const message = resultMessage(result);
    throw fail(message, isAuthMessage(message) ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR');
  }
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = extractText(result);
  if (!text) throw fail('上游返回空响应', 'UPSTREAM_EMPTY_RESPONSE');
  const parsed = parseText(text);
  if (!isUsefulPayload(parsed)) throw fail('上游响应格式无效', 'UPSTREAM_INVALID_RESPONSE');
  return parsed;
}

export async function resolve(address, _options, ctx) {
  const { type, category } = parseAddress(address);
  const result = await ctx.mcp.call(TOOL_NAME, {
    category,
    lang: 'both',
    limit: 20,
  });
  const content = unwrap(result);
  return {
    type,
    data: {
      category,
      lang: 'both',
      content,
    },
  };
}

export const adapterId = ADAPTER_ID;
