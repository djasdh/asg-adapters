const ADAPTER_ID = 'lotsbusiness-5455e216';

const SOURCES = {
  businesses: 'lotsbusiness_list_businesses',
  profile: 'lotsbusiness_google_profile',
  listing: 'lotsbusiness_directories',
  email: 'lotsbusiness_email',
};

const OBJECT_META = {
  profile: { text: 'Google 商家资料状态' },
  listing: { text: '目录刊登指引' },
  email: { text: '商家邮箱状态' },
};

function fail(message, code) {
  throw Object.assign(new Error(message), { code });
}

function parseAddress(address) {
  const match = /^(profile|listing|email)=(.+)$/.exec(address);
  if (!match) fail('未知地址，应为 profile=、listing= 或 email= 加企业名称', 'OBJECT_INVALID_REF');
  let name;
  try {
    name = decodeURIComponent(match[2]).trim();
  } catch {
    fail('地址中的企业名称编码无效', 'OBJECT_INVALID_REF');
  }
  if (!name || /[\u0000-\u001f]/.test(name)) {
    fail('地址中的企业名称不能为空或包含控制字符', 'OBJECT_INVALID_REF');
  }
  return { kind: match[1], name };
}

function normalizeName(value) {
  return String(value).normalize('NFC').trim().toLowerCase();
}

function responseText(response) {
  const content = Array.isArray(response && response.content) ? response.content : [];
  return content
    .filter((item) => item && typeof item.text === 'string')
    .map((item) => item.text)
    .join(' ')
    .trim();
}

function upstreamError(response, label) {
  const text = responseText(response);
  const upper = text.toUpperCase();
  let code = 'UPSTREAM_ERROR';
  if (/AUTH|OAUTH|UNAUTHORIZED|TOKEN|401|SIGN.?IN/.test(upper)) code = 'OBJECT_AUTH_REQUIRED';
  else if (/BUSINESS_NOT_ACTIVE|NOT_LIVE/.test(upper)) code = 'OBJECT_UNAVAILABLE';
  return Object.assign(new Error(text || `${label}失败`), { code });
}

function parseContentJson(response, label) {
  const text = responseText(response);
  if (!text) fail(`${label}未返回内容`, 'UPSTREAM_INVALID_RESPONSE');
  try {
    return JSON.parse(text);
  } catch {
    fail(`${label}返回了非 JSON 内容`, 'UPSTREAM_INVALID_RESPONSE');
  }
}

function asObject(data, label) {
  if (Array.isArray(data)) return { items: data };
  if (data && typeof data === 'object') return data;
  fail(`${label}返回格式不是对象`, 'UPSTREAM_INVALID_RESPONSE');
}

function payload(response, label) {
  if (!response) fail(`${label}无响应`, 'UPSTREAM_ERROR');
  if (response.isError) throw upstreamError(response, label);
  const data = response.structuredContent ?? parseContentJson(response, label);
  return asObject(data, label);
}

async function callSource(ctx, source, args, label) {
  let response;
  try {
    response = await ctx.mcp.call(source, args);
  } catch (error) {
    throw Object.assign(new Error((error && error.message) || `${label}失败`), {
      code: 'UPSTREAM_UNAVAILABLE',
    });
  }
  return payload(response, label);
}

function extractBusinesses(data) {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data.businesses)) return data.businesses;
  if (Array.isArray(data.items)) return data.items;
  return [];
}

function businessId(row) {
  const id = row && (row.business_id ?? row.id);
  if (id === undefined || id === null || id === '') return null;
  return id;
}

async function findBusiness(name, ctx) {
  const data = await callSource(ctx, SOURCES.businesses, {}, '读取企业列表');
  const wanted = normalizeName(name);
  const rows = extractBusinesses(data);
  const matches = rows.filter(
    (row) => row && typeof row.name === 'string' && normalizeName(row.name) === wanted,
  );
  if (matches.length === 0) fail(`未找到名称完全匹配的企业：${name}`, 'OBJECT_NOT_FOUND');
  if (matches.length > 1) fail(`存在多个同名企业，无法唯一确定：${name}`, 'OBJECT_AMBIGUOUS');
  const id = businessId(matches[0]);
  if (id === null) fail('上游企业列表缺少企业标识', 'UPSTREAM_INVALID_RESPONSE');
  return { id, name: matches[0].name };
}

async function readObject(kind, id, ctx) {
  if (kind === 'profile') {
    return callSource(ctx, SOURCES.profile, { business_id: id }, '读取 Google 商家资料状态');
  }
  if (kind === 'listing') {
    return callSource(
      ctx,
      SOURCES.listing,
      { action: 'list', business_id: id },
      '读取目录刊登指引',
    );
  }
  return callSource(ctx, SOURCES.email, { action: 'status', business_id: id }, '读取商家邮箱状态');
}

function buildLinks(kind, encodedName) {
  const links = {};
  for (const [type, meta] of Object.entries(OBJECT_META)) {
    if (type === kind) continue;
    links[type] = {
      ref: `${ADAPTER_ID}@${type}=${encodedName}`,
      text: meta.text,
    };
  }
  return links;
}

export async function resolve(address, _options, ctx) {
  const { kind, name } = parseAddress(address);
  const business = await findBusiness(name, ctx);
  const data = await readObject(kind, business.id, ctx);
  const encodedName = encodeURIComponent(business.name);
  return {
    type: kind,
    data,
    links: buildLinks(kind, encodedName),
  };
}
