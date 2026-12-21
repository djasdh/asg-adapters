const ADAPTER_ID = 'whalesync-0a332509';
const ISSUE_TOOL = 'sync_get_issue';
const REF_PREFIX = `${ADAPTER_ID}@`;
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;

function domainError(code, message) {
  return Object.assign(new Error(message), { code });
}

function invalidResponse(message) {
  return domainError('UPSTREAM_INVALID_RESPONSE', message);
}

function parseIssueId(address) {
  if (typeof address !== 'string' || !address.startsWith(REF_PREFIX)) {
    throw domainError('OBJECT_INVALID_REF', `地址应以 ${REF_PREFIX} 开头`);
  }
  const local = address.slice(REF_PREFIX.length);
  const separator = local.indexOf('=');
  if (separator < 0 || local.slice(0, separator) !== 'issue') {
    throw domainError('OBJECT_INVALID_REF', '仅支持 issue=<issueId>');
  }
  const issueId = local.slice(separator + 1);
  if (!ID_PATTERN.test(issueId)) {
    throw domainError('OBJECT_INVALID_REF', 'issueId 格式无效');
  }
  return issueId;
}

function classify(text) {
  if (/401|403|unauthor|not authori|forbidden|oauth|authenticat|access token/i.test(text)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/404|not.?found|does not exist|no such/i.test(text)) {
    return 'OBJECT_NOT_FOUND';
  }
  return 'UPSTREAM_ERROR';
}

function failure(code) {
  const messages = {
    OBJECT_AUTH_REQUIRED: '读取 Whalesync 问题需要有效的 OAuth 授权',
    OBJECT_NOT_FOUND: 'Whalesync 中未找到该问题',
    UPSTREAM_ERROR: 'Whalesync 读取问题失败'
  };
  return domainError(code, messages[code] || messages.UPSTREAM_ERROR);
}

function textBlocks(result) {
  if (!Array.isArray(result?.content)) return [];
  return result.content
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text);
}

function decodePayload(result) {
  if (!result) throw invalidResponse('Whalesync 返回为空');
  if (result.isError) throw failure(classify(textBlocks(result).join(' ')));
  if (result.structuredContent !== undefined) return result.structuredContent;
  for (const text of textBlocks(result)) {
    try {
      return JSON.parse(text);
    } catch {
      // 继续检查后续文本块
    }
  }
  throw invalidResponse('Whalesync 未返回可解析的结构化数据');
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function selectIssue(payload) {
  if (!isRecord(payload)) throw invalidResponse('Whalesync 返回的问题数据不是对象');
  const candidates = [
    payload.issue,
    payload.data?.issue,
    payload.result?.issue,
    payload.data,
    payload.result
  ];
  for (const candidate of candidates) {
    if (isRecord(candidate) && Object.keys(candidate).length > 0) return candidate;
  }
  if (Object.keys(payload).length > 0) return payload;
  throw invalidResponse('Whalesync 返回的问题对象为空');
}

export async function resolve(address, _options, ctx) {
  const issueId = parseIssueId(address);
  let result;
  try {
    result = await ctx.mcp.call(ISSUE_TOOL, { issueId });
  } catch (error) {
    const detail = `${error?.code ?? ''} ${error?.message ?? ''}`;
    throw failure(classify(detail));
  }
  const data = selectIssue(decodePayload(result));
  return { type: 'issue', data };
}
