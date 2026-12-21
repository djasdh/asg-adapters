const ADDRESS = 'transactions=default';
const TOOL = 'abu_dhabi_property_transactions';

function failure(message, code) {
  return Object.assign(new Error(message), { code });
}

function authHint(message) {
  return /(^|\D)(401|403)(\D|$)|unauthori[sz]ed|forbidden|token|api[ _-]?key|credential/i.test(
    message
  );
}

function upstreamFailure(message) {
  const text = String(message || '上游 MCP 调用失败');
  return failure(text, authHint(text) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR');
}

function textContent(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function parsePayload(result) {
  if (result?.isError) {
    throw upstreamFailure(textContent(result) || '上游工具返回错误');
  }
  if (result?.structuredContent != null) {
    return result.structuredContent;
  }
  const text = textContent(result).trim();
  if (!text) {
    throw upstreamFailure('上游未返回可解析的数据');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw upstreamFailure('上游返回的文本不是 JSON');
  }
}

function extractRows(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === 'object') {
    if (Array.isArray(payload.items)) return payload.items;
    if (Array.isArray(payload.rows)) return payload.rows;
  }
  throw upstreamFailure('上游未返回成交记录数组，可能是运行信息或不支持的响应结构');
}

async function callActor(ctx, signal) {
  try {
    return await ctx.mcp.call(TOOL, {}, { signal });
  } catch (error) {
    throw upstreamFailure(error?.message || String(error));
  }
}

export async function resolve(address, { signal }, ctx) {
  if (address !== ADDRESS) {
    throw failure('未知的房产成交对象地址', 'OBJECT_INVALID_REF');
  }

  const result = await callActor(ctx, signal);
  const rows = extractRows(parsePayload(result));

  return {
    type: 'transactions',
    data: {
      rows,
      count: rows.length
    }
  };
}
