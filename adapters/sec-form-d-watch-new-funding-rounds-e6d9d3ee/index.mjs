const TOOL = 'jacob-droid--sec-form-d-watch';

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function parsePayload(result) {
  if (result.structuredContent != null) return result.structuredContent;
  const parts = Array.isArray(result.content) ? result.content : [];
  const textPart = parts.find(
    (part) => part && part.type === 'text' && typeof part.text === 'string'
  );
  if (!textPart) {
    throw fail('上游未返回可解析的 Form D 数据', 'UPSTREAM_INVALID_RESPONSE');
  }
  try {
    return JSON.parse(textPart.text);
  } catch {
    throw fail('上游返回的 Form D 数据不是有效 JSON', 'UPSTREAM_INVALID_RESPONSE');
  }
}

function findRows(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  for (const key of ['items', 'filings', 'results', 'data']) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  return [];
}

function normalizeFiling(row) {
  if (!row || typeof row !== 'object') return null;
  const { companyName, filingUrl } = row;
  if (typeof companyName !== 'string' || !companyName.trim()) return null;
  if (typeof filingUrl !== 'string' || !filingUrl.trim()) return null;
  return {
    ...row,
    companyName: companyName.trim(),
    filingUrl: filingUrl.trim()
  };
}

function normalizeRows(payload) {
  return findRows(payload).map(normalizeFiling).filter(Boolean);
}

export async function resolve(address, _options, ctx) {
  const match = /^form=([A-Za-z0-9]+)$/.exec(address);
  if (!match) {
    throw fail('未知地址，仅支持 form=D', 'OBJECT_INVALID_REF');
  }
  if (match[1] !== 'D') {
    throw fail('未找到该 SEC 表单类型的申报数据', 'OBJECT_NOT_FOUND');
  }

  const result = await ctx.mcp.call(TOOL, {});
  if (!result || result.isError) {
    throw fail('读取 SEC Form D 申报失败', 'UPSTREAM_ERROR');
  }

  const filings = normalizeRows(parsePayload(result));
  if (!filings.length) {
    throw fail('上游未返回可用的 Form D 申报记录', 'OBJECT_NOT_FOUND');
  }

  return {
    type: 'form',
    data: {
      formType: 'D',
      count: filings.length,
      filings
    }
  };
}
