const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._~-]{0,127}$/;
const AUTH_PATTERN = /(unauthor|authentic|oauth|login|api[ _-]?key|credential|forbidden|401|403)/i;
const NOT_FOUND_PATTERN = /(not[ _-]?found|404|no such|does not exist)/i;

const OBJECT_SPECS = {
  bill: {
    tool: 'mercoa_get_invoice',
    param: 'invoiceId',
    wrapper: 'invoice',
    label: '账单',
  },
  transaction: {
    tool: 'mercoa_get_transaction',
    param: 'transactionId',
    wrapper: 'transaction',
    label: '交易',
  },
};

function makeError(code, message) {
  return Object.assign(new Error(message), { code });
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseAddress(address) {
  const match = typeof address === 'string'
    ? /^(bill|transaction)=(.+)$/.exec(address)
    : null;
  if (!match || !ID_PATTERN.test(match[2])) {
    throw makeError('OBJECT_INVALID_REF', '地址必须为 bill=<invoiceId> 或 transaction=<transactionId>');
  }
  return { type: match[1], id: match[2] };
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

function firstText(result) {
  if (!result || !Array.isArray(result.content)) return null;
  for (const item of result.content) {
    if (item && item.type === 'text' && typeof item.text === 'string') {
      return item.text;
    }
  }
  return null;
}

function classifyError(rawText) {
  const text = String(rawText || '').slice(0, 500);
  if (AUTH_PATTERN.test(text)) {
    return makeError('OBJECT_AUTH_REQUIRED', `上游需要有效的 Mercoa 授权: ${text || '未授权'}`);
  }
  if (NOT_FOUND_PATTERN.test(text)) {
    return makeError('OBJECT_NOT_FOUND', `未找到指定对象: ${text || '不存在'}`);
  }
  return makeError('UPSTREAM_ERROR', `上游读取失败: ${text || '未知错误'}`);
}

function invalidResponse(message) {
  return makeError('UPSTREAM_INVALID_RESPONSE', message);
}

function parsePayload(result) {
  if (isRecord(result?.structuredContent)) return result.structuredContent;

  const text = firstText(result);
  if (text === null) throw invalidResponse('上游未返回可解析的 JSON 内容');

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw invalidResponse('上游文本内容不是合法 JSON');
  }
  if (!isRecord(parsed)) throw invalidResponse('上游返回内容不是对象');
  return parsed;
}

async function callRead(tool, args, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    throw classifyError(messageOf(error));
  }
  if (result?.isError) {
    throw classifyError(firstText(result) || '上游工具返回错误');
  }
  return parsePayload(result);
}

function unwrap(payload, key) {
  const nested = isRecord(payload) ? payload[key] : null;
  return isRecord(nested) ? nested : payload;
}

function validateObject(data, expectedId, label) {
  if (!isRecord(data) || typeof data.id !== 'string' || data.id.length === 0) {
    throw invalidResponse(`上游${label}响应缺少字符串 id`);
  }
  if (data.id !== expectedId) {
    throw invalidResponse(`上游返回的${label} ID 与请求不一致`);
  }
}

export async function resolve(address, _options, ctx) {
  const parsed = parseAddress(address);
  const spec = OBJECT_SPECS[parsed.type];
  const raw = await callRead(spec.tool, { [spec.param]: parsed.id }, ctx);
  const data = unwrap(raw, spec.wrapper);
  validateObject(data, parsed.id, spec.label);
  return { type: parsed.type, data };
}
