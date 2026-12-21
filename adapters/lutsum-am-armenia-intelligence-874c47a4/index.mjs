const ADAPTER_ID = 'lutsum-am-armenia-intelligence-874c47a4';

const REF_RE = /^company=([A-Za-z0-9][A-Za-z0-9._-]{0,199})$/;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
const HVHH_RE = /^\d{8}$/;

const ROW_KEYS = ['results', 'items', 'hits', 'rows', 'data', 'companies'];
const TYPE_KEYS = ['type', 'kind', 'entity_type', 'entityType', 'category'];
const HVHH_KEYS = ['hvhh', 'tax_id', 'taxId', 'vat_id'];
const ID_KEYS = ['hvhh', 'tax_id', 'taxId', 'entity_id', 'entityId', 'slug', 'identifier', 'id'];
const NAME_KEYS = ['name', 'title', 'label', 'company_name', 'companyName', 'legal_name', 'legalName'];
const SUMMARY_KEYS = ['description', 'summary', 'snippet', 'subtitle', 'address', 'region', 'marz', 'type'];

const COMPANY_TYPE_RE = /compan|business|organi[sz]ation|\borg\b|registry|legal|taxpayer|enterprise|entity|фирм|компан|ընկեր/i;
const OTHER_TYPE_RE = /event|law|place|poi|afisha|gastro|stay|tour|winery|settlement|specialist|catalog|briefing|product|bank|fx|currency|միջոցառ|событ|закон|мест/i;
const NOT_FOUND_RE = /not found|no such|unknown|не найден|չի գտնվել/i;
const AUTH_RE = /auth|unauthorized|forbidden|api key|401|403/i;

export async function resolve(address, {signal, version}, ctx) {
  const match = REF_RE.exec(address);
  if (!match) throw Object.assign(new Error('未知地址'), {code: 'OBJECT_INVALID_REF'});

  const result = await ctx.mcp.call('lutsum_get_company_360', {identifier: match[1]});
  if (result?.isError) throw mapError(result);

  const data = readPayload(result);
  if (!isObject(data)) throw new Error('上游返回的公司数据格式无效');
  return {type: 'company', data};
}

export const engine = {
  id: 'gateway.search:lutsum-am-armenia-intelligence-874c47a4',
  group: 'gateway.search',
  name: 'lutsum-am',
  displayName: 'LUTSUM.AM 公开数据搜索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['Yerevan IT company', '02955391', 'Երևան ընկերություն']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const q = typeof query === 'string' ? query.trim() : '';
      if (!q) return fail(started, '查询不能为空');
      if (options?.signal?.aborted) return fail(started, '搜索已取消');

      let result;
      try {
        result = await ctx.mcp.call('lutsum_search_armenia', {q, limit: clampLimit(options?.recallLimit)});
      } catch (error) {
        return fail(started, messageOf(error, '搜索请求失败'));
      }
      if (result?.isError) return fail(started, contentText(result) || '上游搜索失败');

      try {
        const rows = extractRows(readPayload(result));
        const results = toResults(rows, clampLimit(options?.recallLimit));
        return {ok: true, latencyMs: Date.now() - started, results};
      } catch (error) {
        return fail(started, messageOf(error, '搜索结果解析失败'));
      }
    }
  }
};

function clampLimit(value) {
  const number = Number(value);
  const base = Number.isFinite(number) ? Math.trunc(number) : 10;
  return Math.min(20, Math.max(1, base));
}

function fail(started, message) {
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: {kind: 'api', message: String(message).slice(0, 300)}
  };
}

function messageOf(error, fallback) {
  const message = error && typeof error.message === 'string' ? error.message.trim() : '';
  return message || fallback;
}

function contentText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  const parts = result.content.map(item => (item && typeof item.text === 'string' ? item.text : ''));
  return parts.join('\n').trim();
}

function readPayload(result) {
  if (result && result.structuredContent != null) return result.structuredContent;
  const text = contentText(result);
  if (!text) throw new Error('上游未返回数据');
  return JSON.parse(text);
}

function mapError(result) {
  const message = contentText(result) || '上游工具返回错误';
  if (NOT_FOUND_RE.test(message)) return Object.assign(new Error(message), {code: 'OBJECT_NOT_FOUND'});
  if (AUTH_RE.test(message)) return Object.assign(new Error(message), {code: 'OBJECT_AUTH_REQUIRED'});
  return new Error(message.slice(0, 300));
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function extractRows(payload) {
  if (Array.isArray(payload)) return payload;
  if (!isObject(payload)) return [];

  for (const key of ROW_KEYS) {
    const value = payload[key];
    if (Array.isArray(value)) return value;
    if (isObject(value)) {
      const nested = extractRows(value);
      if (nested.length) return nested;
    }
  }
  return [];
}

function toResults(rows, limit) {
  const results = [];
  const seen = new Set();

  for (const row of rows) {
    if (results.length >= limit) break;
    const hit = toResult(row);
    if (!hit || seen.has(hit.ref)) continue;
    seen.add(hit.ref);
    results.push(hit);
  }
  return results;
}

function toResult(row) {
  if (!isObject(row)) return null;
  const identifier = companyIdentifier(row);
  if (!identifier) return null;

  const ref = `${ADAPTER_ID}@company=${identifier}`;
  return {ref, text: singleLine(resultText(row, identifier))};
}

function companyIdentifier(row) {
  const type = firstScalar(row, TYPE_KEYS);
  if (isOtherType(type)) return '';

  const hvhh = firstScalar(row, HVHH_KEYS);
  if (HVHH_RE.test(hvhh)) return hvhh;

  if (isCompanyType(type)) {
    const identifier = sanitizeId(firstScalar(row, ID_KEYS));
    if (identifier) return identifier;
    return fromDomainOrUrl(row);
  }
  return '';
}

function isCompanyType(type) {
  return !!type && COMPANY_TYPE_RE.test(type);
}

function isOtherType(type) {
  if (!type) return false;
  if (COMPANY_TYPE_RE.test(type)) return false;
  return OTHER_TYPE_RE.test(type);
}

function sanitizeId(value) {
  return ID_RE.test(value) ? value : '';
}

function fromDomainOrUrl(row) {
  const domain = normalizeDomain(firstScalar(row, ['domain', 'website']));
  if (domain) return domain;
  return companyFromUrl(firstScalar(row, ['url', 'link', 'href']));
}

function normalizeDomain(value) {
  const host = value
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .split('/')[0]
    .trim();
  return /^[a-z0-9][a-z0-9.-]*\.am$/i.test(host) ? host : '';
}

function companyFromUrl(url) {
  if (!url) return '';
  const pattern = /^https?:\/\/(?:www\.)?lutsum\.am\/(?:(?:en|ru|hy)\/)?(?:company|companies|org|organization|business)\/([A-Za-z0-9][A-Za-z0-9._-]{0,199})\/?$/i;
  const match = pattern.exec(url);
  return match ? match[1] : '';
}

function firstScalar(object, keys) {
  for (const key of keys) {
    const value = object[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return '';
}

function resultText(row, identifier) {
  const name = firstScalar(row, NAME_KEYS);
  const summary = firstScalar(row, SUMMARY_KEYS);
  const parts = [];

  if (name) parts.push(name);
  if (summary && summary !== name) parts.push(summary);
  if (!parts.length) parts.push(`公司 ${identifier}`);
  return parts.join(' — ');
}

function singleLine(value) {
  return String(value).replace(/\s+/g, ' ').trim().slice(0, 400);
}
