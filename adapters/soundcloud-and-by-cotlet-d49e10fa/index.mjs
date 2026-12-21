const SOURCE = 'soundcloud_cotlet_insights';
const WINDOW = 'DAYS_7';

function invalidRef() {
  return Object.assign(new Error('未知地址，仅支持 api=DAYS_7'), { code: 'OBJECT_INVALID_REF' });
}

function authError() {
  return Object.assign(new Error('需要有效的 Cotlet API 凭据'), { code: 'OBJECT_AUTH_REQUIRED' });
}

function upstreamError() {
  return Object.assign(new Error('SoundCloud 上游读取失败'), { code: 'OBJECT_UPSTREAM_ERROR' });
}

function responseText(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  return parts
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join(' ');
}

function throwIfFailed(result) {
  if (!result?.isError) return;
  if (/\b(401|403)\b|unauthori[sz]ed|forbidden|api[ _-]?key|credential|token/i.test(responseText(result))) {
    throw authError();
  }
  throw upstreamError();
}

function parsePayload(result) {
  if (result?.structuredContent !== undefined) return result.structuredContent;
  const text = result?.content?.find((part) => part?.type === 'text' && typeof part.text === 'string')?.text;
  if (typeof text !== 'string') throw upstreamError();
  try {
    return JSON.parse(text);
  } catch {
    throw upstreamError();
  }
}

export async function resolve(address, { signal, version }, ctx) {
  if (address !== `api=${WINDOW}`) throw invalidRef();

  const result = await ctx.mcp.call(SOURCE, { window: WINDOW }, { signal });
  throwIfFailed(result);

  const data = parsePayload(result);
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw upstreamError();

  return { type: 'api', data };
}
