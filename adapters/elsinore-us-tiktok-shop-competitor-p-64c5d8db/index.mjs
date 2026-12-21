const STORE_PATTERN = /^[A-Za-z0-9@._ -]{1,120}$/;

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function classifyUpstreamError(message) {
  if (/auth|unauthor|forbidden|401|403/i.test(message)) return 'OBJECT_AUTH_REQUIRED';
  if (/not found|unknown|no such|invalid store/i.test(message)) return 'OBJECT_NOT_FOUND';
  return 'UPSTREAM_ERROR';
}

function textFromResult(result) {
  if (!result || !Array.isArray(result.content)) return '';
  const part = result.content.find(
    (item) => item && item.type === 'text' && typeof item.text === 'string'
  );
  return part ? part.text : '';
}

function extractPayload(result) {
  if (result && result.isError) {
    const message = textFromResult(result) || '上游返回错误';
    throw Object.assign(new Error(message.slice(0, 300)), {
      code: classifyUpstreamError(message)
    });
  }
  if (result && result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = textFromResult(result);
  if (!text) {
    throw Object.assign(new Error('上游响应为空'), { code: 'UPSTREAM_ERROR' });
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw Object.assign(new Error('上游响应不是 JSON'), { code: 'UPSTREAM_ERROR' });
  }
  if (!data || typeof data !== 'object') {
    throw Object.assign(new Error('上游响应格式异常'), { code: 'UPSTREAM_ERROR' });
  }
  return data;
}

function parseAddress(address) {
  const match = /^(alert|price|product)=(.+)$/.exec(String(address ?? '').trim());
  if (!match) throw invalidRef('未知地址，应为 alert=<store>、price=<store> 或 product=<store>');
  const store = match[2].trim();
  if (!STORE_PATTERN.test(store)) throw invalidRef('无效的店铺标识');
  return { type: match[1], store };
}

export async function resolve(address, _options, ctx) {
  const { type, store } = parseAddress(address);

  if (type === 'product') {
    const data = extractPayload(await ctx.mcp.call('get_store_products', { store }));
    return { type: 'product', data };
  }

  const args = { store, limit: 20 };
  args.kind = type === 'price' ? 'price_change' : 'all';
  const data = extractPayload(await ctx.mcp.call('get_store_events', args));
  return { type, data };
}
