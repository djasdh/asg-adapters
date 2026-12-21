const PAYMENT_RE = /402|payment|x402|usdc/i;
const NOT_FOUND_RE = /not found|404/i;

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string' || !address) throw invalidRef('地址为空');
  const eq = address.indexOf('=');
  if (eq === -1) throw invalidRef('地址格式应为 <类型>=<值>');
  const kind = address.slice(0, eq);
  const value = address.slice(eq + 1);
  if (kind === 'page') return resolvePage(value, ctx);
  if (kind === 'rss-feed') return resolveFeed(value, ctx);
  if (kind === 'crypto') return resolveCrypto(value, ctx);
  if (kind === 'repository') return resolveRepository(value, ctx);
  throw invalidRef('不支持的对象类型：' + kind);
}

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function invalidRef(message) {
  return fail('OBJECT_INVALID_REF', message);
}

function errorMessage(err) {
  if (err && typeof err.message === 'string') return err.message;
  return String(err);
}

function classify(message) {
  if (PAYMENT_RE.test(message)) {
    return fail('OBJECT_AUTH_REQUIRED', '上游需要 x402 支付凭据：' + message);
  }
  if (NOT_FOUND_RE.test(message)) {
    return fail('OBJECT_NOT_FOUND', '上游未找到对象：' + message);
  }
  return fail('UPSTREAM_ERROR', '上游调用失败：' + message);
}

function firstText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  const first = result.content[0];
  return first && typeof first.text === 'string' ? first.text : '';
}

function rpcErrorMessage(result) {
  const parts = [];
  const content = result && Array.isArray(result.content) ? result.content : [];
  for (const item of content) {
    if (item && typeof item.text === 'string') parts.push(item.text);
  }
  if (result && result.error) {
    parts.push(typeof result.error === 'string' ? result.error : errorMessage(result.error));
  }
  return parts.join(' ').trim();
}

function extractData(result) {
  if (result && result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = firstText(result);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function callUpstream(tool, args, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (err) {
    throw classify(errorMessage(err));
  }
  if (result && result.isError) throw classify(rpcErrorMessage(result) || '上游返回 isError');
  const data = extractData(result);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw fail('UPSTREAM_ERROR', '上游响应不是 JSON 对象');
  }
  if (data.ok !== true) {
    const detail = data.error === undefined ? '响应缺少 ok=true' : String(data.error);
    throw classify(detail);
  }
  return data;
}

function decodeValue(value, label) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw invalidRef(label + ' 值不是有效的 URL 编码');
  }
}

function parseHttpsUrl(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  return u.protocol === 'https:' ? u : null;
}

async function resolvePage(value, ctx) {
  const u = parseHttpsUrl(decodeValue(value, 'page'));
  if (!u) throw invalidRef('page 需要公开的 HTTPS 网页地址');
  const data = await callUpstream('web_to_markdown', { url: u.href }, ctx);
  if (typeof data.markdown !== 'string') throw fail('UPSTREAM_ERROR', '上游响应缺少 markdown');
  return { type: 'page', data };
}

async function resolveFeed(value, ctx) {
  const u = parseHttpsUrl(decodeValue(value, 'rss-feed'));
  if (!u) throw invalidRef('rss-feed 需要公开的 HTTPS 订阅源地址');
  const data = await callUpstream('feed_parse', { url: u.href }, ctx);
  if (!Array.isArray(data.items)) throw fail('UPSTREAM_ERROR', '上游响应缺少 items 数组');
  return { type: 'rss-feed', data };
}

async function resolveCrypto(value, ctx) {
  const m = /^fear-greed(?:;days=(\d{1,2}))?$/.exec(value);
  if (!m) throw invalidRef('crypto 地址应为 fear-greed 或 fear-greed;days=1..30');
  const days = m[1] === undefined ? 7 : Number(m[1]);
  if (days < 1 || days > 30) throw invalidRef('days 必须在 1 到 30 之间');
  const data = await callUpstream('crypto_fear_greed', { days: String(days) }, ctx);
  if (!data.current || typeof data.current !== 'object') {
    throw fail('UPSTREAM_ERROR', '上游响应缺少 current');
  }
  return { type: 'crypto', data };
}

async function resolveRepository(value, ctx) {
  const m = /^([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})$/.exec(value);
  if (!m) throw invalidRef('repository 地址应为 owner/repo');
  const data = await callUpstream('github_repo_intel', { owner: m[1], repo: m[2] }, ctx);
  if (typeof data.full_name !== 'string') throw fail('UPSTREAM_ERROR', '上游响应缺少 full_name');
  return { type: 'repository', data };
}
