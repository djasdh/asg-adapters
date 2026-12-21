const DEFS = {
  rent_cap: {
    tool: 'lookup_reference_rent',
    required: ['address'],
    any: ['address'],
    params: {
      address: 'string',
      rooms: 'number',
      furnished: 'boolean',
      constructionPeriod: 'string',
      propertyType: 'string',
      surface: 'number'
    }
  },
  rent_control: {
    tool: 'check_rent_control_perimeter',
    required: [],
    any: ['address', 'commune', 'inseeCode'],
    params: {
      address: 'string',
      commune: 'string',
      inseeCode: 'string'
    }
  }
};

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function parseQuery(query) {
  const params = new URLSearchParams(query || '');
  const out = {};
  for (const [key, value] of params) {
    if (Object.prototype.hasOwnProperty.call(out, key)) return null;
    out[key] = value;
  }
  return out;
}

function coerce(kind, value) {
  if (kind === 'number') {
    if (!/^\d+(?:\.\d+)?$/.test(value)) return undefined;
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : undefined;
  }
  if (kind === 'boolean') {
    if (value === 'true') return true;
    if (value === 'false') return false;
    return undefined;
  }
  return value.length > 0 ? value : undefined;
}

function buildInput(name, params) {
  const def = DEFS[name];
  if (!def) return { error: fail('未知的法规主题', 'OBJECT_INVALID_REF') };

  const input = {};
  for (const [key, value] of Object.entries(params)) {
    const kind = def.params[key];
    if (!kind) return { error: fail(`不支持的参数: ${key}`, 'OBJECT_INVALID_REF') };
    const converted = coerce(kind, value);
    if (converted === undefined) return { error: fail(`参数无效: ${key}`, 'OBJECT_INVALID_REF') };
    input[key] = converted;
  }

  for (const key of def.required) {
    if (input[key] === undefined) return { error: fail(`缺少参数: ${key}`, 'OBJECT_INVALID_REF') };
  }
  if (def.any && !def.any.some((key) => input[key] !== undefined)) {
    return { error: fail('至少需要 address、commune 或 inseeCode 之一', 'OBJECT_INVALID_REF') };
  }
  return { input };
}

function extractData(result) {
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = Array.isArray(result.content)
    ? result.content.filter((part) => part && part.type === 'text' && typeof part.text === 'string')
        .map((part) => part.text).join('\n')
    : '';
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function errorMessage(result) {
  if (!result || !Array.isArray(result.content)) return '上游未返回错误详情';
  const text = result.content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text).join('\n');
  return text || '上游返回错误';
}

function classify(message) {
  const text = String(message || '').toLowerCase();
  if (/auth|unauthori|forbidden|token|api key/.test(text)) return 'OBJECT_AUTH_REQUIRED';
  if (/not found|introuvable|inconnu|no result|aucun/.test(text)) return 'OBJECT_NOT_FOUND';
  return 'OBJECT_READ_FAILED';
}

export async function resolve(address, { signal, version }, ctx) {
  const match = /^law=([a-z_]+)(?:\?(.*))?$/.exec(address);
  if (!match) throw fail('未知地址', 'OBJECT_INVALID_REF');

  const params = parseQuery(match[2]);
  if (!params) throw fail('查询参数重复', 'OBJECT_INVALID_REF');

  const built = buildInput(match[1], params);
  if (built.error) throw built.error;

  let result;
  try {
    result = await ctx.mcp.call(DEFS[match[1]].tool, built.input);
  } catch (error) {
    throw fail(`上游调用失败: ${error && error.message ? error.message : '未知错误'}`, 'OBJECT_READ_FAILED');
  }

  if (!result || result.isError) {
    const message = errorMessage(result);
    throw fail(`读取失败: ${message}`, classify(message));
  }

  const data = extractData(result);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw fail('上游返回格式异常', 'OBJECT_READ_FAILED');
  }
  return { type: 'law', data };
}
