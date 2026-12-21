const TOOL = 'news_feed_count';

function fail(message, code) {
  const err = new Error(message);
  if (code) err.code = code;
  return err;
}

function parseFeedAddress(address) {
  const m = /^feed=(.+)$/.exec(address);
  if (!m) throw fail('未知地址，应为 feed=<URL 编码的订阅源地址>', 'OBJECT_INVALID_REF');
  let raw = m[1];
  try {
    raw = decodeURIComponent(raw);
  } catch {
    // 保留原值，交由后续 URL 校验判定
  }
  if (!/^https?:\/\//i.test(raw)) {
    throw fail('订阅源地址必须是 http(s) URL', 'OBJECT_INVALID_REF');
  }
  return raw;
}

function readText(r) {
  const parts = r?.content;
  if (!Array.isArray(parts)) return '';
  const hit = parts.find((c) => c && c.type === 'text' && typeof c.text === 'string');
  return hit ? hit.text : '';
}

function extractPayload(r) {
  if (r && r.structuredContent && typeof r.structuredContent === 'object' && !Array.isArray(r.structuredContent)) {
    return r.structuredContent;
  }
  const text = readText(r);
  if (!text) throw fail('上游未返回可解析内容', 'OBJECT_PARSE_ERROR');
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw fail('上游返回非 JSON 内容', 'OBJECT_PARSE_ERROR');
  }
  if (typeof payload === 'number') return { count: payload };
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw fail('上游返回格式不符合预期', 'OBJECT_PARSE_ERROR');
  }
  return payload;
}

export async function resolve(address, { signal, version }, ctx) {
  const url = parseFeedAddress(address);
  const r = await ctx.mcp.call(TOOL, { url });
  if (r && r.isError) {
    const detail = readText(r) || '上游工具返回错误';
    if (/auth|unauthor|forbidden|credential/i.test(detail)) {
      throw fail(`订阅源读取需要凭据或访问受限: ${detail}`, 'OBJECT_AUTH_REQUIRED');
    }
    throw fail(`上游读取失败: ${detail}`);
  }
  const payload = extractPayload(r);
  return { type: 'feed', data: { ...payload, url } };
}
