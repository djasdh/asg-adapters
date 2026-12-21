const SOURCE = 'json_schema_enforcer_atom';
const ADDRESS_PATTERN = /^verdict=(\S+)$/;
const AUTH_PATTERN = /\b401\b|\b403\b|unauthori[sz]ed|forbidden|missing or invalid gateway api key|does not hold the .* scope|scope_required|bearer/i;

function objectError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function decodeAddress(address) {
  const match = ADDRESS_PATTERN.exec(address);
  if (!match) {
    throw objectError('地址必须是 verdict=<百分号编码的输入 JSON>', 'OBJECT_INVALID_REF');
  }
  let input;
  try {
    input = JSON.parse(decodeURIComponent(match[1]));
  } catch {
    throw objectError('地址中的输入不是有效的百分号编码 JSON', 'OBJECT_INVALID_REF');
  }
  const hasPayload = isObject(input) && Object.prototype.hasOwnProperty.call(input, 'payload');
  if (!hasPayload || !isObject(input.schema)) {
    throw objectError('输入必须是包含 payload 和对象型 schema 的 JSON 对象', 'OBJECT_INVALID_REF');
  }
  return { payload: input.payload, schema: input.schema };
}

function errorText(response) {
  const parts = [];
  if (response && isObject(response.error) && typeof response.error.message === 'string') {
    parts.push(response.error.message);
  }
  if (response && Array.isArray(response.content)) {
    for (const item of response.content) {
      if (item && item.type === 'text' && typeof item.text === 'string') parts.push(item.text);
    }
  }
  return parts.length ? parts.join(' ').slice(0, 2000) : '上游返回工具错误';
}

function parseContent(response) {
  const items = response && Array.isArray(response.content) ? response.content : [];
  for (const item of items) {
    if (item && item.type === 'text' && typeof item.text === 'string') {
      try {
        return JSON.parse(item.text);
      } catch {
        throw objectError('上游文本内容不是可解析的 JSON 裁决', 'OBJECT_INVALID_RESPONSE');
      }
    }
  }
  throw objectError('上游响应缺少裁决内容', 'OBJECT_INVALID_RESPONSE');
}

function isViolation(value) {
  return isObject(value)
    && ['path', 'rule', 'expected', 'found'].every((key) => typeof value[key] === 'string');
}

function isVerdict(value) {
  if (!isObject(value)) return false;
  const stringsOk = Array.isArray(value.unsupported_keywords)
    && value.unsupported_keywords.every((item) => typeof item === 'string');
  const stampOk = value.stamp === undefined || typeof value.stamp === 'string';
  return typeof value.valid === 'boolean'
    && Array.isArray(value.violations)
    && value.violations.every(isViolation)
    && Number.isInteger(value.checks_performed)
    && value.checks_performed >= 0
    && stringsOk
    && typeof value.summary === 'string'
    && stampOk;
}

function ensureVerdict(value) {
  if (!isVerdict(value)) {
    throw objectError('上游响应不符合 JSON Schema 裁决对象结构', 'OBJECT_INVALID_RESPONSE');
  }
  return value;
}

function extractResult(response) {
  if (response && response.isError) throw objectError(errorText(response), 'OBJECT_UPSTREAM_ERROR');
  if (response && isObject(response.structuredContent)) {
    return ensureVerdict(response.structuredContent);
  }
  return ensureVerdict(parseContent(response || {}));
}

function mapError(error) {
  if (error && typeof error.code === 'string' && error.code.startsWith('OBJECT_')) return error;
  const message = error && typeof error.message === 'string' && error.message
    ? error.message
    : String(error || '上游调用失败');
  const authFailure = AUTH_PATTERN.test(message)
    || (error && (error.status === 401 || error.status === 403));
  return objectError(message, authFailure ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR');
}

export async function resolve(address, _context, ctx) {
  const input = decodeAddress(address);
  let response;
  try {
    response = await ctx.mcp.call(SOURCE, input);
  } catch (error) {
    throw mapError(error);
  }
  try {
    return { type: 'verdict', data: extractResult(response) };
  } catch (error) {
    throw mapError(error);
  }
}
