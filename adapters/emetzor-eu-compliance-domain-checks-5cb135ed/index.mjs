const DOMAIN_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/;

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function invalidRef(message = '未知地址，或地址参数格式不正确') {
  return fail(message, 'OBJECT_INVALID_REF');
}

function upstreamError(message) {
  return fail(message, 'OBJECT_UPSTREAM_ERROR');
}

function normalizeDomain(value) {
  const domain = value.trim().toLowerCase().replace(/\.$/, '');
  if (!DOMAIN_RE.test(domain)) throw invalidRef('email 地址需要是有效的公网域名');
  return domain;
}

function normalizeHttpUrl(value) {
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    throw invalidRef('地址需要是有效的 HTTP(S) URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw invalidRef('地址仅支持 HTTP 或 HTTPS');
  }
  if (url.username || url.password) throw invalidRef('地址不能包含用户名或密码');
  url.hash = '';
  return url.href;
}

const TARGETS = Object.freeze({
  email: {
    source: 'emetzor_email_security',
    field: 'domain',
    normalize: normalizeDomain,
    input: domain => ({ domains: [domain] }),
  },
  feed: {
    source: 'emetzor_feed_validator',
    field: 'url',
    normalize: normalizeHttpUrl,
    input: url => ({ feedUrl: url }),
  },
  screenshot: {
    source: 'emetzor_page_screenshot',
    field: 'url',
    normalize: normalizeHttpUrl,
    input: url => ({ urls: [url] }),
  },
});

function parseAddress(address) {
  const raw = String(address ?? '').trim();
  const separator = raw.indexOf('=');
  if (separator < 1) throw invalidRef();
  const type = raw.slice(0, separator).trim().toLowerCase();
  const value = raw.slice(separator + 1);
  const target = TARGETS[type];
  if (!target || value === '') throw invalidRef();
  return { type, value };
}

function textBlocks(result) {
  const blocks = Array.isArray(result.content) ? result.content : [];
  return blocks
    .filter(block => block && block.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n');
}

function upstreamFailure(result) {
  const text = textBlocks(result);
  const authPattern = /unauthori[sz]ed|forbidden|authentication|api token|apify token|\b401\b|\b403\b/i;
  if (authPattern.test(text)) return fail('Apify 凭据缺失或无效', 'OBJECT_AUTH_REQUIRED');
  const detail = text.replace(/\s+/g, ' ').trim().slice(0, 300);
  return upstreamError(detail ? `上游读取失败：${detail}` : '上游读取失败');
}

function ensureSuccess(result) {
  if (!result || typeof result !== 'object') throw upstreamError('上游未返回结果');
  if (result.isError) throw upstreamFailure(result);
}

function parseContentText(result) {
  const text = textBlocks(result).trim();
  if (!text) throw upstreamError('上游未返回可解析的内容');
  try {
    return JSON.parse(text);
  } catch {
    throw upstreamError('上游返回的文本不是可解析的 JSON');
  }
}

function coerceObject(value) {
  if (Array.isArray(value)) return { items: value };
  if (value && typeof value === 'object') return value;
  throw upstreamError('上游返回的数据不是对象或数组');
}

function extractData(result) {
  ensureSuccess(result);
  const data = result.structuredContent ?? parseContentText(result);
  return coerceObject(data);
}

async function callUpstream(ctx, source, input) {
  try {
    const result = await ctx.mcp.call(source, input);
    return extractData(result);
  } catch (error) {
    if (error?.code && String(error.code).startsWith('OBJECT_')) throw error;
    const detail = String(error?.message ?? '未知错误').slice(0, 300);
    throw upstreamError(`上游连接失败：${detail}`);
  }
}

export async function resolve(address, _options, ctx) {
  const { type, value } = parseAddress(address);
  const target = TARGETS[type];
  const normalized = target.normalize(value);
  const report = await callUpstream(ctx, target.source, target.input(normalized));
  return {
    type,
    data: {
      [target.field]: normalized,
      report,
    },
  };
}
