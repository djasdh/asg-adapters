const ADAPTER_ID = 'e-commerce-store-leads-tech-enricher-a847a4a4';
const ENGINE_ID = `gateway.search:${ADAPTER_ID}`;
const ENRICH_SOURCE = 'ecom_store_leads_enrich';
const QUALIFY_SOURCE = 'ecom_store_leads_qualify';

const HOST_RE = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/;
const LEAD_ARRAY_KEYS = ['leads', 'results', 'items', 'stores', 'storefronts', 'records', 'matches', 'data', 'result'];
const LEAD_DOMAIN_KEYS = [
  'storeUrl', 'store_url', 'url', 'website', 'websiteUrl', 'website_url',
  'domain', 'storeDomain', 'store_domain', 'storefrontUrl', 'storefront_url',
  'storefront', 'store', 'hostname', 'host'
];

function makeError(message, code) {
  return Object.assign(new Error(message || '上游返回错误'), { code: code || 'OBJECT_UPSTREAM_ERROR' });
}

function errorMessage(error) {
  if (error && typeof error.message === 'string' && error.message.trim()) return error.message.trim();
  return String(error || '上游返回错误');
}

function errorText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content
    .map(part => (typeof part?.text === 'string' ? part.text : ''))
    .join(' ')
    .trim();
  return text || '上游工具返回错误';
}

function classify(message, fallback) {
  const text = String(message || '').toLowerCase();
  if (/(token|unauthori[sz]ed|forbidden|authentication|apify_token|\b401\b|\b403\b)/.test(text)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/(not found|no lead|no store|invalid (url|domain)|invalid store|unreachable|does not exist)/.test(text)) {
    return 'OBJECT_NOT_FOUND';
  }
  return fallback;
}

function normalizeDomain(value) {
  if (typeof value !== 'string') return null;
  let text = value.trim().toLowerCase();
  if (!text || text.length > 2048) return null;
  text = text.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
  text = text.split(/[/?#]/, 1)[0];
  text = text.replace(/:\d+$/, '').replace(/^www\./, '').replace(/\.$/, '');
  return HOST_RE.test(text) ? text : null;
}

function firstText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const part = content.find(item => typeof item?.text === 'string');
  return part ? part.text : null;
}

function unwrapResult(result) {
  if (result?.structuredContent !== undefined && result?.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = firstText(result);
  if (text === null) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function callUpstream(source, args, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    const message = errorMessage(error);
    throw makeError(message, classify(message, 'OBJECT_UPSTREAM_ERROR'));
  }
  if (result?.isError) {
    const message = errorText(result);
    throw makeError(message, classify(message, 'OBJECT_UPSTREAM_ERROR'));
  }
  return unwrapResult(result);
}

function asObject(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  return { value };
}

export async function resolve(address, options, ctx) {
  const match = /^store=(.+)$/.exec(String(address ?? ''));
  const domain = match ? normalizeDomain(match[1]) : null;
  if (!domain) throw makeError('未知的店铺地址', 'OBJECT_INVALID_REF');
  const payload = await callUpstream(ENRICH_SOURCE, { storeUrl: domain, verifyEmailMx: true }, ctx);
  return { type: 'store', data: asObject(payload) };
}

function findLeadArray(value, depth) {
  if (depth > 4) return [];
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return [];
  for (const key of LEAD_ARRAY_KEYS) {
    const found = findLeadArray(value[key], depth + 1);
    if (found.length > 0) return found;
  }
  return [];
}

function domainFromLead(lead) {
  if (typeof lead === 'string') return normalizeDomain(lead);
  if (!lead || typeof lead !== 'object') return null;
  for (const key of LEAD_DOMAIN_KEYS) {
    const domain = normalizeDomain(lead[key]);
    if (domain) return domain;
  }
  return null;
}

function extractLeads(payload) {
  const leads = findLeadArray(payload, 0);
  if (leads.length > 0) return leads;
  return domainFromLead(payload) ? [payload] : [];
}

function summarizeLead(lead, domain) {
  let raw = '';
  try {
    raw = typeof lead === 'string' ? lead : JSON.stringify(lead);
  } catch {
    raw = '';
  }
  const single = String(raw || '').replace(/\s+/g, ' ').trim();
  const suffix = single.length > 600 ? `${single.slice(0, 597)}...` : single;
  return `${domain}${suffix ? `：${suffix}` : ''}`;
}

function extractResults(payload, limit) {
  const results = [];
  const seen = new Set();
  for (const lead of extractLeads(payload)) {
    if (results.length >= limit) break;
    const domain = domainFromLead(lead);
    if (!domain || seen.has(domain)) continue;
    seen.add(domain);
    results.push({
      ref: `${ADAPTER_ID}@store=${domain}`,
      text: summarizeLead(lead, domain)
    });
  }
  return results;
}

export const engine = {
  id: ENGINE_ID,
  group: 'gateway.search',
  name: 'store-leads',
  displayName: '电商店铺线索搜索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['Shopify fashion stores using Klarna']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const text = typeof query === 'string' ? query.trim() : '';
      if (!text) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'invalid', message: '搜索词不能为空' }
        };
      }
      const limit = Math.max(1, Math.min(25, Number(options?.recallLimit) || 10));
      try {
        const payload = await callUpstream(
          QUALIFY_SOURCE,
          { searchQueries: [text], requireEmail: false },
          ctx
        );
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: extractResults(payload, limit)
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: error?.code === 'OBJECT_AUTH_REQUIRED' ? 'auth' : 'api',
            message: errorMessage(error)
          }
        };
      }
    }
  }
};
