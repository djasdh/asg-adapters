const ADAPTER_ID = 'aureum-technology-website-7d631bc4';

function invalidRef() {
  return Object.assign(new Error('未知地址'), { code: 'OBJECT_INVALID_REF' });
}

function upstreamError(message) {
  return Object.assign(new Error(message || '上游读取失败'), { code: 'UPSTREAM_ERROR' });
}

function textContent(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  return parts
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function objectPayload(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  if (Array.isArray(value)) return { items: value };
  return { value };
}

function parsePayload(result) {
  if (result?.isError) {
    throw upstreamError(textContent(result) || '上游工具返回错误');
  }

  const structured = result?.structuredContent;
  if (structured !== undefined && structured !== null) {
    return objectPayload(structured);
  }

  const text = textContent(result);
  if (!text) throw upstreamError('上游未返回数据');

  try {
    return objectPayload(JSON.parse(text));
  } catch {
    return { text };
  }
}

async function callReadTool(ctx, tool, args) {
  const result = await ctx.mcp.call(tool, args);
  return parsePayload(result);
}

async function fetchCompanyContact(ctx) {
  return callReadTool(ctx, 'firma_und_kontakt', {});
}

async function fetchPrices(ctx, targetGroup) {
  return callReadTool(ctx, 'preise_abfragen', { zielgruppe: targetGroup });
}

export async function resolve(address, _options, ctx) {
  if (address === 'company=aureum') {
    return { type: 'company', data: await fetchCompanyContact(ctx) };
  }

  if (address === 'contact=aureum') {
    return { type: 'contact', data: await fetchCompanyContact(ctx) };
  }

  const price = /^price=(firma|privat|alle)$/.exec(address);
  if (price) {
    return { type: 'price', data: await fetchPrices(ctx, price[1]) };
  }

  throw invalidRef();
}
