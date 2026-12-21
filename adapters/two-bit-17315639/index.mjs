const PLATFORM = 'two-bit-17315639';

function failure(message, code = 'OBJECT_INVALID_REF') {
  return Object.assign(new Error(message), { code });
}

function invalidAddress() {
  return failure('地址格式无效，应为 api=health、company=<domain>、email=<address> 或 profile=<username>');
}

function decodeValue(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw invalidAddress();
  }
}

function parseAddress(address) {
  const raw = typeof address === 'string' ? address : '';
  const separator = raw.indexOf('=');
  if (separator <= 0) throw invalidAddress();
  return { kind: raw.slice(0, separator), value: decodeValue(raw.slice(separator + 1)) };
}

function toolText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function toolFailure(result) {
  const text = toolText(result).slice(0, 500);
  const message = text || 'Two Bit 上游工具返回错误';
  const authProblem = /(^|\D)(401|403)(\D|$)|unauthor|invalid api key|api key|forbidden/i.test(message);
  return failure(message, authProblem ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR');
}

function readResult(result) {
  if (!result || result.isError) throw toolFailure(result);
  if (result.structuredContent != null) return result.structuredContent;
  const text = toolText(result);
  if (!text) throw failure('Two Bit 上游未返回数据', 'OBJECT_UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    throw failure('Two Bit 上游响应不是 JSON', 'OBJECT_UPSTREAM_ERROR');
  }
}

function dataObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length === 0) {
    throw failure('Two Bit 上游返回了空数据或非对象数据', 'OBJECT_UPSTREAM_ERROR');
  }
  return value;
}

function validUsername(value) {
  if (value.length > 150 || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value)) {
    throw failure('profile 地址中的用户名无效');
  }
  return value;
}

function validDomain(value) {
  const domain = value.toLowerCase();
  const label = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
  if (domain.length > 253 || !new RegExp(`^(?:${label}\\.)+${label}$`).test(domain)) {
    throw failure('company 地址中的域名无效');
  }
  return domain;
}

function validEmail(value) {
  if (value.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    throw failure('email 地址中的邮箱格式无效');
  }
  return value;
}

async function readApi(value, ctx) {
  if (value !== 'health') throw failure('api 对象仅支持 api=health');
  const result = await ctx.mcp.call('check_key', {});
  return { type: 'api', data: dataObject(readResult(result)) };
}

async function readCompany(value, ctx) {
  const domain = validDomain(value);
  const result = await ctx.mcp.call('company', { domain });
  return { type: 'company', data: dataObject(readResult(result)) };
}

async function readEmail(value, ctx) {
  const address = validEmail(value);
  const result = await ctx.mcp.call('verify_emails', { emails: [address] });
  return { type: 'email', data: dataObject(readResult(result)) };
}

async function readProfile(value, ctx) {
  const username = validUsername(value);
  const result = await ctx.mcp.call('profile', { username });
  return { type: 'profile', data: dataObject(readResult(result)) };
}

export async function resolve(address, _options, ctx) {
  const { kind, value } = parseAddress(address);
  if (kind === 'api') return readApi(value, ctx);
  if (kind === 'company') return readCompany(value, ctx);
  if (kind === 'email') return readEmail(value, ctx);
  if (kind === 'profile') return readProfile(value, ctx);
  throw failure(`未知对象类型：${kind.slice(0, 40)}`);
}
