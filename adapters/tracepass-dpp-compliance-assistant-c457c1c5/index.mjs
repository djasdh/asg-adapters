const CATEGORY_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const AUTH_RE = /\b401\b|\b403\b|unauthori[sz]ed|authentication|authorization|api[ _-]?key|bearer|access token|forbidden/i;
const NOT_FOUND_RE = /\b404\b|not[ _-]?found|unknown (?:category|template)|no (?:template|data)/i;

function objectError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function invalidRef() {
  return objectError('OBJECT_INVALID_REF', '未知地址');
}

function invalidResponse() {
  return objectError('OBJECT_INVALID_RESPONSE', '上游返回的数据为空或格式不符');
}

function decodePart(part) {
  try {
    return decodeURIComponent(part);
  } catch {
    throw invalidRef();
  }
}

function parseLaw(rest) {
  if (!CATEGORY_RE.test(rest)) throw invalidRef();
  return { type: 'law', category: rest.toLowerCase() };
}

function parseAnswer(rest) {
  const [category, ...pairs] = rest.split(';');
  if (!CATEGORY_RE.test(category) || pairs.length === 0) throw invalidRef();
  const facts = {};
  for (const pair of pairs) {
    const at = pair.indexOf('=');
    if (at <= 0) throw invalidRef();
    const key = decodePart(pair.slice(0, at));
    if (!key || key === '__proto__' || Object.hasOwn(facts, key)) throw invalidRef();
    facts[key] = decodePart(pair.slice(at + 1));
  }
  return { type: 'answer', category: category.toLowerCase(), facts };
}

function parseAddress(address) {
  if (address.startsWith('law=')) return parseLaw(address.slice(4));
  if (address.startsWith('answer=')) return parseAnswer(address.slice(7));
  throw invalidRef();
}

function resultText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function clip(text) {
  const oneLine = String(text).replace(/\s+/g, ' ').trim();
  return oneLine.length > 300 ? `${oneLine.slice(0, 300)}…` : oneLine;
}

function errorFromTool(result) {
  const text = resultText(result);
  if (AUTH_RE.test(text)) {
    return objectError('OBJECT_AUTH_REQUIRED', '上游要求有效的 TracePass 凭据');
  }
  if (NOT_FOUND_RE.test(text)) {
    return objectError('OBJECT_NOT_FOUND', '未找到该类别对应的模板或判定');
  }
  return objectError(
    'OBJECT_UPSTREAM_ERROR',
    text ? `上游返回错误：${clip(text)}` : '上游返回错误',
  );
}

function normalizeThrown(error) {
  if (error?.code && String(error.code).startsWith('OBJECT_')) return error;
  const message = error instanceof Error ? error.message : String(error);
  if (AUTH_RE.test(message)) {
    return objectError('OBJECT_AUTH_REQUIRED', '上游要求有效的 TracePass 凭据');
  }
  return objectError('OBJECT_UPSTREAM_ERROR', `上游调用失败：${clip(message)}`);
}

function asData(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    if (Object.keys(value).length === 0) throw invalidResponse();
    return value;
  }
  if (value === null || value === undefined) throw invalidResponse();
  return { value };
}

function extractData(result) {
  const structured = result?.structuredContent;
  if (structured !== undefined && structured !== null) return asData(structured);
  const text = resultText(result);
  if (!text) throw invalidResponse();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw objectError('OBJECT_INVALID_RESPONSE', '上游文本不是 JSON 数据');
  }
  return asData(parsed);
}

async function readObject(source, payload, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(source, payload);
  } catch (error) {
    throw normalizeThrown(error);
  }
  if (result?.isError) throw errorFromTool(result);
  return extractData(result);
}

export async function resolve(address, _options, ctx) {
  const target = parseAddress(address);
  const source = target.type === 'law'
    ? 'tracepass_templates_law'
    : 'tracepass_scope_answer';
  const payload = target.type === 'law'
    ? { action: 'get', args: { category: target.category } }
    : {
        action: 'check',
        args: { category: target.category, facts: target.facts },
      };
  const data = await readObject(source, payload, ctx);
  return { type: target.type, data };
}
