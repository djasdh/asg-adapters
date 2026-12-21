const PLACE_LIMIT = 240;

function invalidRef() {
  return Object.assign(new Error('地址格式无效，应为 place=<地点名> 或 climate=<地点名>'), {
    code: 'OBJECT_INVALID_REF',
  });
}

function toolError(result) {
  const detail = Array.isArray(result?.content)
    ? result.content.map((item) => item?.text || '').join(' ')
    : '';
  if (/auth|unauthori[sz]ed|forbidden|401|403/i.test(detail)) {
    return Object.assign(new Error('读取失败：上游要求授权'), { code: 'OBJECT_AUTH_REQUIRED' });
  }
  if (/not found|no match|unknown place|404/i.test(detail)) {
    return Object.assign(new Error('读取失败：未找到该地点'), { code: 'OBJECT_NOT_FOUND' });
  }
  return new Error('读取失败：Criora 返回工具错误');
}

function parseText(result) {
  const text = Array.isArray(result?.content)
    ? result.content.find((item) => item?.type === 'text' && typeof item.text === 'string')?.text
    : undefined;
  if (!text) throw new Error('读取失败：上游未返回可用数据');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('读取失败：无法解析上游返回的 JSON');
  }
}

function payload(result) {
  if (!result || result.isError) throw toolError(result);
  const data = result.structuredContent ?? parseText(result);
  if (!data || typeof data !== 'object') {
    throw new Error('读取失败：上游数据结构无效');
  }
  return data;
}

function parseAddress(address) {
  if (typeof address !== 'string') throw invalidRef();
  const match = /^(place|climate)=(.+)$/.exec(address);
  const place = match?.[2].trim();
  if (!match || !place || place.length > PLACE_LIMIT) throw invalidRef();
  return { type: match[1], place };
}

export async function resolve(address, options, ctx) {
  const { type, place } = parseAddress(address);
  const result = type === 'place'
    ? await ctx.mcp.call('assess_place', { places: [{ place }] })
    : await ctx.mcp.call('get_forecast', { place });
  return { type, data: payload(result) };
}
