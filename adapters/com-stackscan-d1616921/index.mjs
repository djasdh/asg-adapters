const TOOLS = {
  company: 'lookup_company',
  techstack: 'lookup_domain_technologies',
};

const MISS_RE = /no data available|no data|not found|未找到|无数据/i;
const AUTH_RE = /unauthorized|invalid api token|missing configuration|authentication required|401/i;

function fail(code, message) {
  return Object.assign(new Error(message), code ? { code } : {});
}

function invalidRef() {
  return fail('OBJECT_INVALID_REF', '未知地址，应为 company=<domain> 或 techstack=<domain>');
}

function normalizeDomain(value) {
  let domain = String(value).trim().toLowerCase();
  domain = domain.replace(/^https?:\/\//, '').replace(/^www\./, '');
  domain = domain.split(/[/?#]/)[0].replace(/\.$/, '');
  const valid = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain);
  if (!valid) throw invalidRef();
  return domain;
}

function parseAddress(address) {
  const match = /^(company|techstack)=(.+)$/.exec(String(address ?? ''));
  if (!match) throw invalidRef();
  return { type: match[1], domain: normalizeDomain(match[2]) };
}

function textOf(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function upstreamError(message) {
  if (MISS_RE.test(message)) return fail('OBJECT_NOT_FOUND', 'StackScan 没有该域名的数据');
  if (AUTH_RE.test(message)) return fail('OBJECT_AUTH_REQUIRED', 'StackScan 需要有效的 API 令牌与工作区 ID');
  return new Error((message || '上游查询失败').slice(0, 300));
}

function rawValue(result) {
  if (result?.structuredContent !== undefined && result?.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = textOf(result);
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function checkFailureObject(value) {
  if (value.success === false || value.ok === false) {
    const message = String(value.error ?? value.message ?? '上游查询失败');
    throw upstreamError(message);
  }
}

function normalizePayload(value) {
  if (typeof value === 'string') {
    if (MISS_RE.test(value)) throw fail('OBJECT_NOT_FOUND', 'StackScan 没有该域名的数据');
    if (AUTH_RE.test(value)) throw fail('OBJECT_AUTH_REQUIRED', 'StackScan 需要有效的 API 令牌与工作区 ID');
    return { text: value };
  }
  if (Array.isArray(value)) return { items: value };
  if (!value || typeof value !== 'object') throw new Error('上游返回格式异常');
  checkFailureObject(value);
  return value;
}

function parseResult(result) {
  if (result?.isError) throw upstreamError(textOf(result));
  const value = rawValue(result);
  if (value === undefined) throw new Error('上游返回为空');
  return normalizePayload(value);
}

export async function resolve(address, _options, ctx) {
  const target = parseAddress(address);
  const result = await ctx.mcp.call(TOOLS[target.type], { domain: target.domain });
  const data = parseResult(result);
  return { type: target.type, data };
}
