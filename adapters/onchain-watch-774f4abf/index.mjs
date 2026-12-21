function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function parseMcpResult(result, objectName) {
  if (!result) fail('OBJECT_FETCH_FAILED', '上游未返回结果');
  if (result.isError) {
    const text = typeof result.content?.[0]?.text === 'string' ? result.content[0].text : '';
    if (/401|403|unauthori[sz]ed|forbidden|api[_ ]?key|bearer/i.test(text)) {
      fail('OBJECT_AUTH_REQUIRED', '上游要求有效的 OnChain Watch API Key');
    }
    if (/not found|unknown|不存在/i.test(text)) {
      fail('OBJECT_NOT_FOUND', `未找到${objectName}`);
    }
    fail('OBJECT_FETCH_FAILED', text || `读取${objectName}失败`);
  }
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = result.content?.find?.((part) => typeof part?.text === 'string')?.text;
  if (!text) fail('OBJECT_FETCH_FAILED', '上游响应缺少结构化内容');
  try {
    return JSON.parse(text);
  } catch {
    fail('OBJECT_FETCH_FAILED', '上游响应不是有效的 JSON');
  }
}

async function callTool(tool, args, ctx) {
  const result = await ctx.mcp.call(tool, args);
  return parseMcpResult(result, tool);
}

function requireFields(data, fields) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    fail('OBJECT_FETCH_FAILED', '上游响应不是对象');
  }
  for (const field of fields) {
    if (data[field] === undefined || data[field] === null || data[field] === '') {
      fail('OBJECT_NOT_FOUND', '上游未返回目标数据');
    }
  }
  return data;
}

async function resolvePrice(match, ctx) {
  const symbol = match[1].toUpperCase();
  const data = await callTool('ocw_price', { symbol }, ctx);
  return { type: 'price', data: requireFields(data, ['symbol', 'price']) };
}

async function resolveCrypto(match, ctx) {
  const id = match[1].toLowerCase();
  const data = await callTool('ocw_crypto', { id }, ctx);
  return { type: 'crypto', data: requireFields(data, ['id']) };
}

export async function resolve(address, { signal, version }, ctx) {
  const price = /^price=([A-Za-z0-9][A-Za-z0-9._-]{0,39})$/.exec(address);
  if (price) return resolvePrice(price, ctx);
  const crypto = /^crypto=([a-z0-9][a-z0-9-]{0,63})$/i.exec(address);
  if (crypto) return resolveCrypto(crypto, ctx);
  fail('OBJECT_INVALID_REF', '未知的 OnChain Watch 对象地址');
}
