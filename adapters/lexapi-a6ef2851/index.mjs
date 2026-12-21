const AUTH_RE = /401|unauthori[sz]ed|not authenticated|api[_ ]?key|oauth|credential/i;
const NOT_FOUND_RE = /404|not found|no such|does not exist/i;

function coded(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function invalid(message) {
  return coded(message, 'OBJECT_INVALID_REF');
}

function textOf(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  return parts
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function classify(error) {
  const message = error instanceof Error ? error.message : String(error || 'LexAPI 调用失败');
  if (AUTH_RE.test(message)) return coded(message, 'OBJECT_AUTH_REQUIRED');
  if (NOT_FOUND_RE.test(message)) return coded(message, 'OBJECT_NOT_FOUND');
  return error instanceof Error ? error : new Error(message);
}

function decodePart(raw, label) {
  let value;
  try {
    value = decodeURIComponent(raw).trim();
  } catch {
    throw invalid(`${label} 的 URL 编码无效`);
  }
  if (!value) throw invalid(`${label} 不能为空`);
  return value;
}

function readPayload(result) {
  let data = result.structuredContent;
  if (data == null) {
    const text = textOf(result);
    if (!text) throw new Error('LexAPI 返回空结果');
    try {
      data = JSON.parse(text);
    } catch {
      data = { text };
    }
  }
  if (Array.isArray(data)) return { items: data };
  if (data && typeof data === 'object') return data;
  return { value: data };
}

async function invoke(source, args, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    throw classify(error);
  }
  if (!result) throw new Error('LexAPI 未返回结果');
  if (result.isError) throw classify(new Error(textOf(result) || 'LexAPI 工具返回错误'));
  return readPayload(result);
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw invalid('地址必须是字符串');

  const law = /^law=((?:CELEX:)?[0-9A-Za-z][0-9A-Za-z()._-]{4,})(?:;article=(.+))?$/i.exec(address);
  if (law) {
    const args = { celex: law[1].replace(/^CELEX:/i, '') };
    if (law[2] != null) args.articleId = decodePart(law[2], 'article');
    return { type: 'law', data: await invoke('lexapi_get_document', args, ctx) };
  }

  const citation = /^citation=(.+)$/.exec(address);
  if (citation) {
    const value = decodePart(citation[1], 'citation');
    return { type: 'citation', data: await invoke('lexapi_check_citation', { citation: value }, ctx) };
  }

  if (address === 'api=self') {
    return { type: 'api', data: await invoke('lexapi_info', {}, ctx) };
  }

  throw invalid(`不支持的地址：${address}`);
}
