const ADAPTER = 'fishpond-company-intel-10c901d2';
const SOURCE = {
  profile: 'fishpond_company_profile',
  contact: 'fishpond_contact_details'
};
const DOMAIN_RE = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const META_KEYS = ['runId', 'actorId', 'actorRunId', 'status', 'datasetId', 'defaultDatasetId'];

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function parseAddress(address) {
  const match = /^(company|profile|contact)=([^/?#\s=]+)$/.exec(address);
  if (!match) {
    throw fail('未知地址，应为 company=域名、profile=域名 或 contact=域名', 'OBJECT_INVALID_REF');
  }
  const domain = match[2].toLowerCase().replace(/\.$/, '');
  if (!DOMAIN_RE.test(domain)) {
    throw fail('地址中的域名格式无效', 'OBJECT_INVALID_REF');
  }
  return { type: match[1], domain, website: `https://${domain}` };
}

function textOf(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function payloadOf(result) {
  if (result?.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = textOf(result);
  if (!text) throw fail('上游未返回数据', 'OBJECT_UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游返回内容不是有效 JSON', 'OBJECT_UPSTREAM_ERROR');
  }
}

function rowsOf(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  for (const key of ['items', 'results', 'data', 'output', 'datasetItems']) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  if (META_KEYS.some((key) => key in payload)) return [];
  return [payload];
}

function upstreamFailure(result) {
  const detail = textOf(result) || JSON.stringify(result?.structuredContent ?? '');
  const auth = /401|403|unauthori[sz]ed|forbidden|not authenticated|api token|authorization/i.test(detail);
  return fail(
    auth ? 'Apify 凭据缺失或无效' : '上游读取失败',
    auth ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR'
  );
}

async function fetchRow(ctx, type, website, signal) {
  let result;
  try {
    result = await ctx.mcp.call(SOURCE[type], { urls: [website] }, { signal });
  } catch (error) {
    throw fail(`上游调用失败：${error?.message ?? '未知错误'}`, 'OBJECT_UPSTREAM_ERROR');
  }
  if (result?.isError) throw upstreamFailure(result);
  const rows = rowsOf(payloadOf(result))
    .filter((row) => row && typeof row === 'object' && !Array.isArray(row));
  if (!rows.length) throw fail('上游未找到该公司数据', 'OBJECT_NOT_FOUND');
  return rows[0];
}

function refOf(type, domain) {
  return `${ADAPTER}@${type}=${domain}`;
}

function companyLinks(domain) {
  return {
    profile: { ref: refOf('profile', domain), text: '网站公司档案' },
    contact: { ref: refOf('contact', domain), text: '公开联系方式' }
  };
}

function backLink(domain) {
  return { company: { ref: refOf('company', domain), text: '公司汇总档案' } };
}

async function buildCompany(ctx, domain, website, signal) {
  const [profile, contacts] = await Promise.all([
    fetchRow(ctx, 'profile', website, signal),
    fetchRow(ctx, 'contact', website, signal)
  ]);
  return {
    type: 'company',
    data: { website, profile, contacts },
    links: companyLinks(domain)
  };
}

export async function resolve(address, { signal } = {}, ctx) {
  const { type, domain, website } = parseAddress(address);
  if (type === 'company') return buildCompany(ctx, domain, website, signal);
  const row = await fetchRow(ctx, type, website, signal);
  return {
    type,
    data: { ...row, website },
    links: backLink(domain)
  };
}
