const MEDIA_KINDS = ['image', 'gif', 'video'];

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasRecords(data, keys) {
  return keys.every((key) => isRecord(data[key]));
}

function errorText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .slice(0, 500);
}

function upstreamError(result) {
  const text = errorText(result) || '上游未返回错误说明';
  const auth = /unauthori[sz]ed|forbidden|api[_ -]?key|bearer|invalid.{0,12}(token|key)|\b401\b|\b403\b/i.test(text);
  if (auth) return fail('OBJECT_AUTH_REQUIRED', `上游要求有效的 SFW API 凭据：${text}`);
  return fail('OBJECT_UNAVAILABLE', `上游处理失败：${text}`);
}

function payload(result) {
  if (result?.isError) throw upstreamError(result);
  let data = result?.structuredContent;
  if (data === undefined) {
    const text = errorText(result);
    if (!text) throw fail('OBJECT_UNAVAILABLE', '上游未返回结构化结果');
    try {
      data = JSON.parse(text);
    } catch {
      throw fail('OBJECT_UNAVAILABLE', '上游文本结果不是 JSON');
    }
  }
  if (!isRecord(data)) throw fail('OBJECT_UNAVAILABLE', '上游返回的结果不是对象');
  return data;
}

function parseMediaRef(address) {
  const match = /^(image|gif|video)=(\S+)$/.exec(address);
  if (!match) return null;
  let parsed;
  try {
    parsed = new URL(match[2]);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  return { type: match[1], url: parsed.href };
}

async function loadAnalysis(ctx, type, url) {
  const result = await ctx.mcp.call('sfw_analyze_url', { url });
  const data = payload(result);
  if (!hasRecords(data, ['media', 'nudity', 'flags', 'usage'])) {
    throw fail('OBJECT_UNAVAILABLE', '上游分析结果缺少必要字段');
  }
  if (data.media.kind !== type) {
    throw fail('OBJECT_INVALID_REF', `地址声明为 ${type}，上游识别为 ${String(data.media.kind)}`);
  }
  return data;
}

async function loadAccount(ctx) {
  const result = await ctx.mcp.call('sfw_get_account', {});
  const data = payload(result);
  const keys = ['tier', 'limits', 'balance', 'month'];
  if (!keys.every((key) => key in data)) {
    throw fail('OBJECT_UNAVAILABLE', '上游账户结果缺少必要字段');
  }
  return data;
}

export async function resolve(address, _options, ctx) {
  if (address === 'account=me') {
    return { type: 'account', data: await loadAccount(ctx) };
  }
  const ref = parseMediaRef(address);
  if (!ref || !MEDIA_KINDS.includes(ref.type)) {
    throw fail('OBJECT_INVALID_REF', '未知地址，应为 image|gif|video=<公开 HTTP(S) URL> 或 account=me');
  }
  return { type: ref.type, data: await loadAnalysis(ctx, ref.type, ref.url) };
}
