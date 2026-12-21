const SOURCES = Object.freeze({
  alert: 'agentalerts_841147fa_get_alert',
  filing: 'agentalerts_841147fa_get_filing',
  crypto: 'agentalerts_841147fa_get_crypto',
  price: 'agentalerts_841147fa_get_price',
});

const SPECS = [
  {
    type: 'alert',
    pattern: /^alert=([A-Za-z0-9._:-]+)$/,
    request: (match) => ({source: SOURCES.alert, args: {id: match[1]}}),
  },
  {
    type: 'filing',
    pattern: /^filing=([A-Za-z0-9-]+)$/,
    request: (match) => ({source: SOURCES.filing, args: {accession_number: match[1]}}),
  },
  {
    type: 'crypto',
    pattern: /^crypto=([A-Za-z0-9._-]+)$/,
    request: (match) => ({source: SOURCES.crypto, args: {symbol: match[1]}}),
  },
  {
    type: 'price',
    pattern: /^price=([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)$/,
    request: (match) => ({
      source: SOURCES.price,
      args: {symbol: `${match[1]}/${match[2]}`},
    }),
  },
];

function failure(message, code) {
  return Object.assign(new Error(message), code ? {code} : {});
}

function stripFence(text) {
  return text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
}

function responseError(response) {
  const parts = response?.content;
  if (!Array.isArray(parts)) return '未知错误';
  const text = parts
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join(' ')
    .trim();
  return text ? text.slice(0, 300) : '未知错误';
}

function readPayload(response) {
  const structured = response?.structuredContent;
  if (structured && typeof structured === 'object') return structured;
  const text = response?.content?.find?.((part) => part?.type === 'text')?.text;
  if (typeof text !== 'string') return null;
  try {
    const parsed = JSON.parse(stripFence(text));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

async function callTool(ctx, source, args) {
  let response;
  try {
    response = await ctx.mcp.call(source, args);
  } catch (error) {
    const detail = error?.message || '未知错误';
    throw failure(`上游调用失败：${detail}`, 'UPSTREAM_ERROR');
  }
  if (response?.isError) {
    throw failure(`上游返回错误：${responseError(response)}`, 'UPSTREAM_ERROR');
  }
  const payload = readPayload(response);
  if (!payload) {
    throw failure('上游未返回有效 JSON 对象', 'UPSTREAM_INVALID_RESPONSE');
  }
  return payload;
}

function unwrap(payload, type) {
  const candidates = [payload[type], payload.data, payload.result, payload.item, payload];
  for (const value of candidates) {
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  }
  return null;
}

export async function resolve(address, _options, ctx) {
  const spec = SPECS.find((item) => item.pattern.test(address));
  if (!spec) {
    throw failure('未知的 AgentAlerts 对象地址', 'OBJECT_INVALID_REF');
  }
  const match = spec.pattern.exec(address);
  const request = spec.request(match);
  const payload = await callTool(ctx, request.source, request.args);
  const data = unwrap(payload, spec.type);
  if (!data) {
    throw failure('上游返回的数据不是有效对象', 'UPSTREAM_INVALID_RESPONSE');
  }
  return {type: spec.type, data};
}
