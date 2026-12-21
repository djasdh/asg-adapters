const TOOL = 'passage_data_find_designations';

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function parseAddress(address) {
  const match = /^species=([^#]+)$/.exec(address);
  if (!match) throw fail('地址应为 species=<URL 编码的物种学名>', 'OBJECT_INVALID_REF');

  let name;
  try {
    name = decodeURIComponent(match[1]).trim();
  } catch {
    throw fail('物种学名的 URL 编码无效', 'OBJECT_INVALID_REF');
  }

  if (!name || name.length > 200 || /[\u0000-\u001f\u007f]/.test(name)) {
    throw fail('物种学名为空、过长或包含控制字符', 'OBJECT_INVALID_REF');
  }
  return name;
}

function resultText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((item) => item?.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n')
    .trim();
}

function readPayload(result) {
  if (!result || result.isError) {
    const detail = result ? resultText(result) : '';
    throw fail(
      detail ? `上游拒绝读取: ${detail.slice(0, 300)}` : '上游读取失败',
      'OBJECT_UPSTREAM_ERROR'
    );
  }

  const structured = result.structuredContent;
  const emptyObject =
    structured && typeof structured === 'object' && !Array.isArray(structured) &&
    Object.keys(structured).length === 0;
  if (structured != null && !emptyObject) return structured;

  const text = resultText(result);
  if (!text) throw fail('上游未返回数据', 'OBJECT_BAD_RESPONSE');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游返回的内容不是有效 JSON', 'OBJECT_BAD_RESPONSE');
  }
}

function findRefusal(data) {
  if (data.ok === false || data.status === 'refused' || data.status === 'not_found') return data;
  for (const key of ['refusal', 'error']) {
    if (data[key]) return data;
  }
  for (const key of ['designations', 'rows', 'results', 'entries']) {
    if (Array.isArray(data[key]) && data[key].length === 0) return data;
  }
  return null;
}

function refusalMessage(data) {
  const source = data.refusal ?? data.error ?? data;
  if (typeof source === 'string' && source) return source;
  if (source && typeof source === 'object') {
    const message = source.message ?? source.detail ?? source.code;
    if (typeof message === 'string' && message) return message;
    return JSON.stringify(source).slice(0, 500);
  }
  return '上游未提供该物种的状态数据';
}

function normalizePayload(raw) {
  if (Array.isArray(raw)) {
    if (raw.length === 0) throw fail('上游未提供该物种的状态数据', 'OBJECT_NOT_FOUND');
    return { designations: raw };
  }
  if (!raw || typeof raw !== 'object') {
    throw fail('上游返回格式无效', 'OBJECT_BAD_RESPONSE');
  }
  if (Object.keys(raw).length === 0) {
    throw fail('上游返回空对象', 'OBJECT_BAD_RESPONSE');
  }

  const refusal = findRefusal(raw);
  if (refusal) throw fail(refusalMessage(refusal), 'OBJECT_NOT_FOUND');
  return raw;
}

export async function resolve(address, _options, ctx) {
  const species = parseAddress(address);

  let result;
  try {
    result = await ctx.mcp.call(TOOL, { species });
  } catch (error) {
    throw fail(`调用上游失败: ${error?.message ?? '未知错误'}`, 'OBJECT_UPSTREAM_ERROR');
  }

  const payload = readPayload(result);
  return { type: 'species', data: normalizePayload(payload) };
}
