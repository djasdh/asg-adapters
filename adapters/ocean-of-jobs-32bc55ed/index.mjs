const ADAPTER = 'ocean-of-jobs-32bc55ed';
const MAX_RESULTS = 25;
const DEFAULT_RESULTS = 10;

const upstreamError = (message) => Object.assign(new Error(message), { code: 'OBJECT_UPSTREAM_ERROR' });
const invalidRef = (message = '未知地址') => Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });

const str = (value) => (typeof value === 'string' ? value.trim() : '');
const oneLine = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

function firstText(response) {
  const content = response && response.content;
  if (!Array.isArray(content)) return '';
  for (const block of content) {
    if (block && block.type === 'text' && typeof block.text === 'string') return block.text;
  }
  return '';
}

function messageFrom(response) {
  return [firstText(response), str(response && response.error && response.error.message)]
    .filter(Boolean)
    .join(' ');
}

function errorFromResponse(response) {
  const message = messageFrom(response) || '上游工具返回错误';
  if (/unauthor|forbidden|api\s*key|401|403/i.test(message)) {
    return Object.assign(new Error(message), { code: 'OBJECT_AUTH_REQUIRED' });
  }
  if (/not\s*found|no\s+such|does\s+not\s+exist|unknown\s+(job|company|listing)/i.test(message)) {
    return Object.assign(new Error(message), { code: 'OBJECT_NOT_FOUND' });
  }
  return upstreamError(message);
}

function looksLikeSchemaError(response) {
  return /invalid|unknown|unexpected|required|missing|argument|parameter|schema|validation/i.test(messageFrom(response));
}

function unwrap(response) {
  if (response.structuredContent != null) return response.structuredContent;
  const text = firstText(response);
  if (!text) throw upstreamError('上游未返回可解析的数据');
  try {
    return JSON.parse(text);
  } catch {
    throw upstreamError('上游返回的数据不是有效 JSON');
  }
}

async function callAdaptive(tool, variants, ctx) {
  let last = null;
  for (const args of variants) {
    const response = await ctx.mcp.call(tool, args);
    if (!response || !response.isError) return response;
    last = response;
    if (!looksLikeSchemaError(response)) return response;
  }
  return last;
}

async function callTool(tool, variants, ctx) {
  const response = await callAdaptive(tool, variants, ctx);
  if (response && response.isError) throw errorFromResponse(response);
  const data = unwrap(response);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw upstreamError('上游返回了无法解析的数据');
  }
  return data;
}

function parseListingAddress(address) {
  const match = /^listing=([^\s]+)$/.exec(address);
  if (!match) return null;
  let id;
  try {
    id = decodeURIComponent(match[1]);
  } catch {
    throw invalidRef('职位地址中的 ID 编码无效');
  }
  if (!id || id.length > 512 || /[\u0000-\u001f\u007f]/.test(id)) {
    throw invalidRef('职位 ID 无效');
  }
  return { id };
}

function decodeCompanyValue(raw) {
  let value;
  try {
    value = decodeURIComponent(raw);
  } catch {
    throw invalidRef('公司地址编码无效');
  }
  if (!value || value.length > 512 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw invalidRef('公司名称或域名无效');
  }
  return value;
}

function parseCompanyAddress(address) {
  const match = /^company=(domain|name):(.+)$/.exec(address);
  if (!match) return null;
  return { kind: match[1], value: decodeCompanyValue(match[2]) };
}

function listingRef(id) {
  return `${ADAPTER}@listing=${encodeURIComponent(String(id))}`;
}

function companyRef(domain, name) {
  if (domain) return `${ADAPTER}@company=domain:${encodeURIComponent(domain)}`;
  return `${ADAPTER}@company=name:${encodeURIComponent(name)}`;
}

function jobVariants(id) {
  return [{ id }, { job_id: id }, { jobId: id }];
}

function companyVariants(company) {
  const primary = company.kind === 'domain' ? { domain: company.value } : { name: company.value };
  return [primary, { query: company.value }, { company: company.value }];
}

function companyLink(node) {
  const raw = node && (node.company ?? node.company_name);
  if (!raw) return undefined;
  if (typeof raw === 'string') {
    const name = raw.trim();
    return name ? { company: { ref: companyRef(null, name), text: name } } : undefined;
  }
  if (typeof raw !== 'object') return undefined;
  const domain = str(raw.domain);
  const name = str(raw.name) || domain;
  if (!domain && !name) return undefined;
  return { company: { ref: companyRef(domain, name), text: name } };
}

async function hydrateListing(id, ctx) {
  const data = await callTool('get_job', jobVariants(id), ctx);
  const node = data.job && typeof data.job === 'object' && !Array.isArray(data.job) ? data.job : data;
  const links = companyLink(node);
  return links ? { type: 'listing', data, links } : { type: 'listing', data };
}

async function hydrateCompany(company, ctx) {
  const data = await callTool('get_company', companyVariants(company), ctx);
  return { type: 'company', data };
}

export async function resolve(address, _options, ctx) {
  const listing = parseListingAddress(address);
  if (listing) return hydrateListing(listing.id, ctx);
  const company = parseCompanyAddress(address);
  if (company) return hydrateCompany(company, ctx);
  throw invalidRef();
}

function rowsFrom(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return [];
  for (const key of ['jobs', 'results', 'items', 'listings', 'data']) {
    if (Array.isArray(data[key])) return data[key];
  }
  return [];
}

function rowId(row) {
  const id = row.id ?? row.job_id ?? row.jobId ?? row.listing_id;
  if (typeof id === 'string') return id.trim() || null;
  if (typeof id === 'number' && Number.isFinite(id)) return String(id);
  return null;
}

function jobTitle(row) {
  return str(row.title) || str(row.name) || str(row.job_title);
}

function companyName(row) {
  const raw = row.company ?? row.company_name ?? row.companyName;
  if (typeof raw === 'string') return raw.trim();
  if (raw && typeof raw === 'object') return str(raw.name) || str(raw.domain);
  return '';
}

function locationText(row) {
  const raw = row.location;
  if (typeof raw === 'string') return raw.trim();
  if (raw && typeof raw === 'object') {
    return oneLine([str(raw.city), str(raw.country)].filter(Boolean).join(', '));
  }
  return oneLine([str(row.city), str(row.country)].filter(Boolean).join(', '));
}

function rowToResult(row) {
  if (!row || typeof row !== 'object') return null;
  const id = rowId(row);
  if (!id) return null;
  const parts = [jobTitle(row), companyName(row), locationText(row)].filter(Boolean);
  if (!parts.length) return null;
  return { ref: listingRef(id), text: oneLine(parts.join(' · ')) };
}

function resultLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return DEFAULT_RESULTS;
  return Math.min(Math.trunc(number), MAX_RESULTS);
}

export const engine = {
  id: 'gateway.search:ocean-of-jobs-32bc55ed',
  group: 'gateway.search',
  name: 'ocean-of-jobs',
  displayName: 'Ocean of Jobs 职位搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['remote kubernetes engineer', 'data analyst in Tel Aviv', 'product designer']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = oneLine(query);
        if (!q) throw new Error('查询词不能为空');
        const limit = resultLimit(options && options.recallLimit);
        const data = await callTool('search_jobs', [{ query: q, limit }], ctx);
        const results = rowsFrom(data).map(rowToResult).filter(Boolean);
        return { ok: true, latencyMs: Math.max(0, Date.now() - started), results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Math.max(0, Date.now() - started),
          error: { kind: 'api', message: oneLine(error && error.message ? error.message : '搜索失败') }
        };
      }
    }
  }
};
