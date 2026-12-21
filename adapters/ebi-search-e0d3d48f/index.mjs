const ADAPTER_ID = 'ebi-search-e0d3d48f';
const DOMAIN_RE = /^[a-z0-9][a-z0-9._-]*$/i;
const DOMAIN_KEYS = ['domain', 'domainId', 'domain_id', 'id'];
const DOMAIN_LIST_KEYS = ['domains', 'matching_domains', 'matchingDomains', 'results', 'items'];
const FIELD_LIST_KEYS = ['fields', 'searchable_fields', 'searchableFields', 'domain_fields', 'domainFields'];

function adapterError(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function pickFirst(object, keys) {
  if (!isObject(object)) return undefined;
  for (const key of keys) {
    const value = object[key];
    if (value !== undefined && value !== null) return value;
  }
  return undefined;
}

function cleanText(value) {
  if (typeof value === 'number') return String(value);
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim();
}

function resultText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n')
    .trim();
}

function parsePayload(result) {
  if (isObject(result?.structuredContent)) return result.structuredContent;
  const text = resultText(result);
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function classifyToolError(result) {
  const message = resultText(result) || '上游工具返回错误';
  if (/auth|unauthori[sz]ed|forbidden|\b401\b|\b403\b/i.test(message)) {
    return adapterError(message, 'OBJECT_AUTH_REQUIRED');
  }
  if (/not found|unknown (?:domain|id)|invalid (?:domain|id)|no such|does not exist|doesn't exist|\b404\b/i.test(message)) {
    return adapterError(message, 'OBJECT_NOT_FOUND');
  }
  return adapterError(message, 'OBJECT_READ_FAILED');
}

function firstArray(payload, keys) {
  if (!isObject(payload)) return [];
  for (const key of keys) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  return [];
}

function fallbackArray(payload) {
  if (!isObject(payload)) return [];
  for (const [key, value] of Object.entries(payload)) {
    if (Array.isArray(value) && !/fail|error|not_found|missing|unavailable/i.test(key)) return value;
  }
  return [];
}

function domainCandidates(payload) {
  if (Array.isArray(payload)) return payload;
  const direct = firstArray(payload, DOMAIN_LIST_KEYS);
  if (direct.length) return direct;
  for (const wrapper of ['data', 'result']) {
    const nested = firstArray(payload?.[wrapper], DOMAIN_LIST_KEYS);
    if (nested.length) return nested;
  }
  return fallbackArray(payload);
}

function readDomainId(item) {
  const raw = pickFirst(item, DOMAIN_KEYS);
  if (typeof raw !== 'string') return '';
  const id = raw.trim().toLowerCase();
  return DOMAIN_RE.test(id) ? id : '';
}

function toCount(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return /^\d+$/.test(text) ? Number(text) : null;
}

function makeDomain(id, item) {
  const record = { domain: id };
  const name = cleanText(pickFirst(item, ['name', 'displayName', 'display_name', 'title', 'label']));
  if (name) record.name = name;
  const description = cleanText(pickFirst(item, ['description', 'desc', 'summary']));
  if (description) record.description = description;
  const category = cleanText(pickFirst(item, ['category', 'group']));
  if (category) record.category = category;
  const hitCount = toCount(pickFirst(item, ['hitCount', 'hit_count', 'hits', 'count', 'total']));
  if (hitCount !== null) record.hitCount = hitCount;
  return record;
}

function normalizeDomain(item) {
  if (!isObject(item)) return null;
  const id = readDomainId(item);
  return id ? makeDomain(id, item) : null;
}

function extractDomains(payload) {
  const domains = [];
  for (const item of domainCandidates(payload)) {
    const domain = normalizeDomain(item);
    if (domain) domains.push(domain);
  }
  return domains;
}

function normalizeLimit(value) {
  const limit = Number(value);
  if (!Number.isFinite(limit) || limit <= 0) return 20;
  return Math.min(Math.floor(limit), 100);
}

function domainText(domain) {
  const title = domain.name ? `${domain.name} [${domain.domain}]` : domain.domain;
  const count = domain.hitCount === undefined ? '' : `命中 ${domain.hitCount} 条`;
  return [title, domain.category, domain.description, count]
    .filter(Boolean)
    .join('；')
    .replace(/\s+/g, ' ')
    .trim();
}

function toSearchResult(domain) {
  return {
    ref: `${ADAPTER_ID}@database=${domain.domain}`,
    text: domainText(domain),
  };
}

async function searchDomains(query, options, ctx) {
  const q = typeof query === 'string' ? query.trim() : '';
  if (!q) throw new Error('搜索词不能为空');
  const result = await ctx.mcp.call('ebi_ebisearch_get_matching_domains', { query: q });
  if (result?.isError) throw new Error(resultText(result) || '上游检索失败');
  const domains = extractDomains(parsePayload(result));
  return domains.slice(0, normalizeLimit(options?.recallLimit)).map(toSearchResult);
}

function errorMessage(error) {
  return error instanceof Error && error.message ? error.message : '上游请求失败';
}

function extractFieldList(payload) {
  if (Array.isArray(payload)) return payload;
  const direct = firstArray(payload, FIELD_LIST_KEYS);
  if (direct.length) return direct;
  for (const wrapper of ['data', 'result']) {
    const nested = firstArray(payload?.[wrapper], FIELD_LIST_KEYS);
    if (nested.length) return nested;
  }
  return [];
}

function normalizeField(item) {
  if (typeof item === 'string') {
    const name = cleanText(item);
    return name ? { name } : null;
  }
  if (!isObject(item)) return null;
  const name = cleanText(pickFirst(item, ['name', 'field', 'fieldName', 'field_name', 'label', 'id']));
  if (!name) return null;
  const description = cleanText(pickFirst(item, ['description', 'desc', 'meaning', 'definition', 'title']));
  return description ? { name, description } : { name };
}

function extractFields(payload) {
  return extractFieldList(payload).map(normalizeField).filter(Boolean);
}

function buildDatabaseData(domain, payload, fields) {
  const data = { domain, fields };
  const name = cleanText(pickFirst(payload, ['name', 'displayName', 'display_name', 'title']));
  if (name) data.name = name;
  const description = cleanText(pickFirst(payload, ['description', 'desc', 'summary']));
  if (description) data.description = description;
  return data;
}

function missingFieldsError(result) {
  const text = resultText(result);
  if (/not found|unknown domain|invalid domain|does not exist|doesn't exist/i.test(text)) {
    return adapterError(text, 'OBJECT_NOT_FOUND');
  }
  return adapterError('上游未返回该数据库的可检索字段', 'OBJECT_READ_FAILED');
}

function parseDomainAddress(address) {
  const match = /^database=([a-z0-9][a-z0-9._-]*)$/i.exec(address);
  if (!match) throw adapterError('未知地址，应为 database=<domain>', 'OBJECT_INVALID_REF');
  return match[1].toLowerCase();
}

export async function resolve(address, _options, ctx) {
  const domain = parseDomainAddress(address);
  const result = await ctx.mcp.call('ebi_ebisearch_get_instructions', { domain });
  if (result?.isError) throw classifyToolError(result);
  const payload = parsePayload(result);
  const fields = extractFields(payload);
  if (!fields.length) throw missingFieldsError(result);
  return { type: 'database', data: buildDatabaseData(domain, payload, fields) };
}

export const engine = {
  id: 'gateway.search:ebi-search-e0d3d48f',
  group: 'gateway.search',
  name: 'ebi_search_e0d3d48f',
  displayName: 'EBI Search 数据库',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['human insulin', 'malaria', 'CRISPR Cas9'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const results = await searchDomains(query, options, ctx);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: errorMessage(error) },
        };
      }
    },
  },
};
