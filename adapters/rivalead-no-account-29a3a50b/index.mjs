const ADAPTER_ID = 'rivalead-no-account-29a3a50b';
const DISCOVER_SOURCE = 'rivalead_discover_saas';
const TEARDOWN_SOURCE = 'rivalead_teardown_site';

const DOMAIN_RE =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const DOMAIN_KEYS = [
  'domain',
  'website_domain',
  'root_domain',
  'website',
  'website_url',
  'url',
  'homepage',
  'homepage_url',
];
const NAME_KEYS = ['name', 'company', 'company_name', 'title', 'legal_name'];
const DESC_KEYS = ['description', 'summary', 'tagline', 'what_it_does', 'positioning'];
const MAX_CANDIDATES = 500;

function failure(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function normalizeDomain(value) {
  if (typeof value !== 'string') return null;
  let text = value.trim().toLowerCase();
  if (!text || /\s/.test(text)) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//.test(text)) text = `https://${text}`;

  let host;
  try {
    host = new URL(text).hostname;
  } catch {
    return null;
  }

  host = host.replace(/^www\./, '').replace(/\.$/, '');
  return DOMAIN_RE.test(host) ? host : null;
}

function parseCompanyAddress(address) {
  const match = /^company=([^=&?#\s]+)$/.exec(address);
  const domain = match ? normalizeDomain(match[1]) : null;
  if (!domain) {
    throw failure('未知地址，应为 company=<domain>', 'OBJECT_INVALID_REF');
  }
  return domain;
}

function responseText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function decodePayload(result) {
  if (result && result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }

  const text = responseText(result);
  if (!text) return null;

  try {
    return JSON.parse(text);
  } catch {
    return { content: text };
  }
}

function clip(text, max = 300) {
  const line = String(text).replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max)}…` : line;
}

function upstreamError(result) {
  const detail = clip(responseText(result));
  if (/auth|unauthori[sz]ed|forbidden|sign.?in|token|401|403/i.test(detail)) {
    return failure(`上游需要授权${detail ? `：${detail}` : ''}`, 'OBJECT_AUTH_REQUIRED');
  }
  return failure(`上游读取失败${detail ? `：${detail}` : ''}`, 'OBJECT_NOT_FOUND');
}

function pickDomain(candidate) {
  for (const key of DOMAIN_KEYS) {
    const domain = normalizeDomain(candidate[key]);
    if (domain) return domain;
  }
  return null;
}

function pickString(candidate, keys) {
  for (const key of keys) {
    const value = candidate[key];
    if (typeof value === 'string' && value.trim()) return value;
  }
  return '';
}

function collectCandidates(node, output, depth = 0) {
  if (depth > 6 || output.length >= MAX_CANDIDATES) return;
  if (!node || typeof node !== 'object') return;

  if (Array.isArray(node)) {
    for (const item of node) collectCandidates(item, output, depth + 1);
    return;
  }

  if (pickDomain(node)) output.push(node);

  for (const value of Object.values(node)) {
    if (value && typeof value === 'object') {
      collectCandidates(value, output, depth + 1);
    }
  }
}

function toSearchResult(candidate) {
  const domain = pickDomain(candidate);
  if (!domain) return null;

  const name = clip(pickString(candidate, NAME_KEYS), 160);
  const description = clip(pickString(candidate, DESC_KEYS), 300);
  const parts = [];

  if (name && name.toLowerCase() !== domain) parts.push(name);
  parts.push(domain);
  if (description) parts.push(description);

  return {
    ref: `${ADAPTER_ID}@company=${domain}`,
    text: clip(parts.join(' — '), 500),
  };
}

function toSearchResults(payload, limit) {
  const candidates = [];
  collectCandidates(payload, candidates);

  const seen = new Set();
  const results = [];

  for (const candidate of candidates) {
    const item = toSearchResult(candidate);
    if (!item || seen.has(item.ref)) continue;

    seen.add(item.ref);
    results.push(item);
    if (results.length >= limit) break;
  }

  return results;
}

function recallLimit(options) {
  const value = Number(options?.recallLimit);
  if (!Number.isFinite(value) || value <= 0) return 10;
  return Math.min(Math.floor(value), 50);
}

function searchFailure(startedAt, message) {
  return {
    ok: false,
    latencyMs: Date.now() - startedAt,
    error: { kind: 'api', message },
  };
}

async function search(query, options, ctx) {
  const startedAt = Date.now();
  const text = typeof query === 'string' ? query.trim() : '';

  if (!text) return searchFailure(startedAt, '查询不能为空');
  if (!ctx?.mcp?.call) return searchFailure(startedAt, '网关未提供 MCP 调用能力');

  try {
    const result = await ctx.mcp.call(
      DISCOVER_SOURCE,
      { query: text },
      { signal: options?.signal },
    );

    if (result?.isError) throw upstreamError(result);

    const payload = decodePayload(result);
    if (payload === null) throw failure('上游未返回内容');

    return {
      ok: true,
      latencyMs: Date.now() - startedAt,
      results: toSearchResults(payload, recallLimit(options)),
    };
  } catch (error) {
    return searchFailure(startedAt, error?.message || '搜索失败');
  }
}

export async function resolve(address, options = {}, ctx) {
  const domain = parseCompanyAddress(address);
  if (!ctx?.mcp?.call) {
    throw failure('网关未提供 MCP 调用能力', 'OBJECT_UPSTREAM');
  }

  const result = await ctx.mcp.call(
    TEARDOWN_SOURCE,
    { website: domain },
    { signal: options.signal },
  );

  if (result?.isError) throw upstreamError(result);

  const payload = decodePayload(result);
  if (payload === null) {
    throw failure('上游未返回站点内容', 'OBJECT_NOT_FOUND');
  }

  let data;
  if (Array.isArray(payload)) data = { items: payload };
  else if (typeof payload === 'object') data = payload;
  else data = { content: payload };

  if (Object.keys(data).length === 0) {
    throw failure('上游未返回站点内容', 'OBJECT_NOT_FOUND');
  }

  return { type: 'company', data };
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'Rivalead 公司发现',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['project management software', 'CRM for sales teams'],
    },
  ],
  runtime: {
    kind: 'search',
    search,
  },
};
