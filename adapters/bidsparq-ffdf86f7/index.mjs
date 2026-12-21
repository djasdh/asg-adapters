const OBJECTS = {
  contact: {
    tool: 'bidsparq_contact_profile',
    arg: 'contact_id',
    keys: ['contact', 'profile'],
  },
  contract: {
    tool: 'bidsparq_contract_vehicle',
    arg: 'vehicle_id',
    keys: ['vehicle', 'contract_vehicle', 'contract'],
  },
};

const REF_PATTERN = /^(contact|contract)=([A-Za-z0-9][A-Za-z0-9._~-]{0,199})$/;
const META_KEYS = new Set(['success', 'ok', 'message', 'meta', 'data', 'error']);

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function asObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

function mapErrorText(text) {
  const message = String(text || '上游读取失败').slice(0, 500);
  if (/(unauthorized|forbidden|invalid .*key|api[_ ]?key|pro max|plan required|\b401\b|\b403\b)/i.test(message)) {
    return fail('OBJECT_AUTH_REQUIRED', message);
  }
  if (/(not found|no such|does not exist|unknown|\b404\b)/i.test(message)) {
    return fail('OBJECT_NOT_FOUND', message);
  }
  return fail('OBJECT_UPSTREAM_ERROR', message);
}

function decode(value) {
  let current = value;
  for (let i = 0; i < 2 && typeof current === 'string'; i += 1) {
    const text = current.trim();
    if (!text) return null;
    try {
      current = JSON.parse(text);
    } catch {
      return text;
    }
  }
  const obj = asObject(current);
  if (obj && Object.keys(obj).length === 1 && Object.prototype.hasOwnProperty.call(obj, 'result')) {
    return decode(obj.result);
  }
  return current;
}

function inspect(value) {
  if (typeof value === 'string') throw mapErrorText(value);
  const obj = asObject(value);
  if (!obj) throw fail('OBJECT_NOT_FOUND', '上游未返回可解析的对象');
  if (obj.error != null) {
    const errorText = asObject(obj.error) ? obj.error.message : obj.error;
    throw mapErrorText(typeof errorText === 'string' ? errorText : JSON.stringify(errorText));
  }
  return obj;
}

function extract(result) {
  if (!result) throw fail('OBJECT_UPSTREAM_ERROR', '上游未返回结果');
  const structured = asObject(result.structuredContent);
  if (structured && Object.keys(structured).length > 0) return decode(structured);
  const content = Array.isArray(result.content) ? result.content : [];
  const textPart = content.find((part) => part && part.type === 'text' && typeof part.text === 'string');
  if (!textPart) throw fail('OBJECT_NOT_FOUND', '上游结果缺少可解析文本');
  return decode(textPart.text);
}

function unwrap(value, keys, depth = 0) {
  const obj = inspect(value);
  for (const key of keys) {
    if (!(key in obj)) continue;
    if (obj[key] == null) throw fail('OBJECT_NOT_FOUND', '未找到指定对象');
    const nested = asObject(obj[key]);
    if (!nested) continue;
    return depth < 2 ? unwrap(nested, keys, depth + 1) : nested;
  }
  if ('data' in obj && obj.data != null) {
    const nested = asObject(obj.data);
    if (nested) return depth < 2 ? unwrap(nested, keys, depth + 1) : nested;
  }
  const meaningful = Object.keys(obj).filter((key) => !META_KEYS.has(key));
  if (meaningful.length === 0) throw fail('OBJECT_NOT_FOUND', '未找到指定对象');
  return obj;
}

function upstreamError(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
  return mapErrorText(text || '上游 MCP 工具返回错误');
}

function normalizeError(err) {
  if (err && typeof err.code === 'string' && err.code.startsWith('OBJECT_')) return err;
  return mapErrorText(err && err.message ? err.message : err);
}

export async function resolve(address, options = {}, ctx) {
  const match = REF_PATTERN.exec(address);
  if (!match) {
    throw fail('OBJECT_INVALID_REF', '无效地址，应为 contact=<contact_id> 或 contract=<vehicle_id>');
  }
  const type = match[1];
  const id = match[2];
  const spec = OBJECTS[type];
  try {
    const result = await ctx.mcp.call(spec.tool, { [spec.arg]: id }, { signal: options.signal });
    if (result?.isError) throw upstreamError(result);
    return { type, data: unwrap(extract(result), spec.keys) };
  } catch (err) {
    throw normalizeError(err);
  }
}
