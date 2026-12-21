const ADAPTER_ID = 'easygroupflights-9eb01889';
const FLIGHT_REF = /^flight=([^\s]+)$/;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function responseText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter(item => item && item.type === 'text' && typeof item.text === 'string')
    .map(item => item.text)
    .join('\n');
}

function upstreamError(result) {
  const message = responseText(result);
  if (/not\s*found|unknown\s+offer|expired|invalid\s+offer|no longer available|offer[^\n]*(?:expired|invalid)/i.test(message)) {
    return fail('机票报价不存在、已失效或已过期', 'OBJECT_NOT_FOUND');
  }
  if (/unauthori[sz]ed|forbidden|authentication|bearer|api[- ]?key|\b401\b|\b403\b/i.test(message)) {
    return fail('easygroupflights 要求授权，当前调用无法读取该报价', 'OBJECT_AUTH_REQUIRED');
  }
  const summary = message.replace(/\s+/g, ' ').trim().slice(0, 200);
  return fail(`easygroupflights 读取报价失败${summary ? `：${summary}` : ''}`);
}

function payloadOf(result) {
  const structured = result && result.structuredContent;
  if (structured && typeof structured === 'object' && !Array.isArray(structured)) {
    return structured;
  }
  const text = responseText(result);
  if (!text) throw fail('easygroupflights 返回了无法解析的空结果');
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch {
    // 下方统一报错。
  }
  throw fail('easygroupflights 返回内容不是 JSON 对象');
}

export async function resolve(address, { signal } = {}, ctx) {
  const match = FLIGHT_REF.exec(address);
  if (!match) {
    throw fail('未知地址，应为 flight=<offer_id>', 'OBJECT_INVALID_REF');
  }

  const offerId = match[1];
  const result = await ctx.mcp.call('egf_get_offer', { offer_id: offerId }, { signal });
  if (result && result.isError) throw upstreamError(result);

  const data = payloadOf(result);
  if (data.offer_id !== undefined && String(data.offer_id) !== offerId) {
    throw fail('easygroupflights 返回的报价与请求的 offer_id 不匹配');
  }

  return { type: 'flight', data };
}

export const adapterId = ADAPTER_ID;
