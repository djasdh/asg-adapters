const ADAPTER = 'sharepdf-56e155fe';
const ACCOUNT_REF = `${ADAPTER}@account`;
const DOCUMENTS_REF = `${ADAPTER}@documents`;

function makeError(message, code) {
  return Object.assign(new Error(message), { code });
}

function errorText(result) {
  if (!result || !Array.isArray(result.content)) return '上游返回错误';
  const text = result.content
    .filter((part) => part && typeof part.text === 'string' && part.text)
    .map((part) => part.text)
    .join(' ')
    .slice(0, 500);
  return text || '上游返回错误';
}

function errorCode(text) {
  return /401|403|unauthor|forbidden|authenticat|api key|token/i.test(text)
    ? 'OBJECT_AUTH_REQUIRED'
    : 'UPSTREAM_ERROR';
}

function parseResult(result) {
  if (!result || result.isError) {
    const text = errorText(result);
    throw makeError(text, errorCode(text));
  }
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const part = Array.isArray(result.content)
    ? result.content.find((p) => p && p.type === 'text' && typeof p.text === 'string')
    : null;
  if (!part || !part.text.trim()) {
    throw makeError('上游未返回可解析内容', 'UPSTREAM_ERROR');
  }
  try {
    return JSON.parse(part.text);
  } catch {
    throw makeError('上游响应不是有效 JSON', 'UPSTREAM_ERROR');
  }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readAccount(result) {
  const data = parseResult(result);
  if (!isRecord(data) || Object.keys(data).length === 0) {
    throw makeError('账户数据格式异常', 'UPSTREAM_ERROR');
  }
  return data;
}

function readDocuments(result) {
  const data = parseResult(result);
  if (Array.isArray(data)) return { items: data };
  if (isRecord(data) && Object.keys(data).length > 0) return data;
  throw makeError('文档列表数据格式异常', 'UPSTREAM_ERROR');
}

export async function resolve(address, _options, ctx) {
  if (address === 'account') {
    const data = readAccount(await ctx.mcp.call('sharepdf_get_account', {}));
    return {
      type: 'account',
      data,
      links: {
        documents: { ref: DOCUMENTS_REF, text: '账户文档库' }
      }
    };
  }

  if (address === 'documents') {
    const data = readDocuments(await ctx.mcp.call('sharepdf_list_documents', {}));
    return {
      type: 'documents',
      data,
      links: {
        account: { ref: ACCOUNT_REF, text: '所属账户' }
      }
    };
  }

  throw makeError('未知地址', 'OBJECT_INVALID_REF');
}
