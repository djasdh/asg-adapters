const ADAPTER_ID = 'mangagen-script-to-manga-comics-and-f4df1edd';
const AUTH_PATTERN = /401|403|unauthori[sz]ed|forbidden|oauth|authentication|not authenticated|login|sign[ -]?in/i;

function errorText(result) {
  if (!Array.isArray(result.content)) return '';
  return result.content
    .map((item) => (item && typeof item.text === 'string' ? item.text : ''))
    .join(' ');
}

function fail(result) {
  const text = errorText(result);
  if (AUTH_PATTERN.test(text)) {
    throw Object.assign(new Error('需要完成 MangaGen OAuth 授权'), {
      code: 'OBJECT_AUTH_REQUIRED'
    });
  }
  throw Object.assign(new Error('MangaGen 上游读取失败'), {
    code: 'OBJECT_UPSTREAM_ERROR'
  });
}

function payload(result) {
  if (result.isError) fail(result);
  const structured = result.structuredContent;
  if (structured && typeof structured === 'object') return structured;

  const text = errorText(result);
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw Object.assign(new Error('MangaGen 返回了无法解析的数据'), {
      code: 'OBJECT_UPSTREAM_INVALID'
    });
  }
  if (!data || typeof data !== 'object') {
    throw Object.assign(new Error('MangaGen 返回了无效数据'), {
      code: 'OBJECT_UPSTREAM_INVALID'
    });
  }
  return data;
}

export async function resolve(address, { signal }, ctx) {
  if (address === 'credit=me') {
    const result = await ctx.mcp.call(
      'mangagen_get_credit_balance',
      {},
      { signal }
    );
    return { type: 'credit', data: payload(result), links: {} };
  }

  if (address === 'pricing=default') {
    const result = await ctx.mcp.call(
      'mangagen_get_media_pricing',
      {},
      { signal }
    );
    return { type: 'pricing', data: payload(result), links: {} };
  }

  throw Object.assign(new Error(`无法识别的 ${ADAPTER_ID} 地址`), {
    code: 'OBJECT_INVALID_REF'
  });
}
