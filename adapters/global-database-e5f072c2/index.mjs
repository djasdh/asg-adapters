const ADAPTER_ID = 'global-database-e5f072c2';
const PREFIX = `${ADAPTER_ID}@`;

const RELATED = {
  registry: { tool: 'kyb_company_details', label: '官方注册记录' },
  financials: { tool: 'get_company_financials', label: '财务数据' },
  ownership: { tool: 'get_company_ownership', label: '股权与集团结构' },
  digital: { tool: 'get_digital_insights', label: '数字足迹' }
};

const WRAP_KEYS = ['companies', 'results', 'items', 'rows', 'matches', 'candidates', 'records', 'data', 'result', 'company'];
const FILTER_KEYS = [
  'name',
  'location_countries',
  'industry_keyword',
  'employees_gte',
  'employees_lte',
  'turnover_gte',
  'turnover_lte',
  'financial_turnover_currency'
];
const TOTAL_KEYS = ['total_companies', 'total', 'totalCount', 'total_count'];
const TOTAL_WRAP_KEYS = ['data', 'meta', 'pagination'];

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function asRecord(value) {
  return isRecord(value) ? value : null;
}

function scalar(value) {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

function firstScalar(...values) {
  for (const value of values) {
    const text = scalar(value);
    if (text) return text;
  }
  return '';
}

function cleanText(value) {
  return scalar(value).replace(/\s+/g, ' ').trim();
}

function entityId(row) {
  const record = asRecord(row);
  if (!record) return '';
  const nested = asRecord(record.company) || asRecord(record.profile);
  return firstScalar(
    record.id,
    record.company_id,
    record.companyId,
    nested?.id,
    nested?.company_id,
    nested?.companyId
  );
}

function entityName(row) {
  const record = asRecord(row);
  if (!record) return '';
  const nested = asRecord(record.company) || asRecord(record.profile);
  return firstScalar(
    record.name,
    record.company_name,
    record.companyName,
    record.legal_name,
    record.legalName,
    record.title,
    nested?.name,
    nested?.company_name,
    nested?.companyName
  );
}

function rowsFrom(payload) {
  if (Array.isArray(payload)) return payload.filter(isRecord);
  const record = asRecord(payload);
  if (!record) return [];
  if (entityId(record)) return [record];
  for (const key of WRAP_KEYS) {
    const value = record[key];
    if (Array.isArray(value) && value.length) return value.filter(isRecord);
    if (asRecord(value)) {
      const rows = rowsFrom(value);
      if (rows.length) return rows;
    }
  }
  return [];
}

function toFinite(value) {
  if (value === undefined || value === null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function readTotal(payload, depth = 0) {
  if (depth > 2) return null;
  const record = asRecord(payload);
  if (!record) return null;
  const direct = TOTAL_KEYS.map(key => toFinite(record[key])).find(value => value !== null);
  if (direct !== undefined) return direct;
  for (const key of TOTAL_WRAP_KEYS) {
    const nested = readTotal(record[key], depth + 1);
    if (nested !== null) return nested;
  }
  return null;
}

function isEmptyPayload(payload) {
  if (payload === null || payload === undefined) return true;
  if (Array.isArray(payload)) return payload.length === 0;
  if (isRecord(payload)) return Object.keys(payload).length === 0;
  return false;
}

function objectData(payload) {
  if (Array.isArray(payload)) return { records: payload };
  const record = asRecord(payload);
  if (!record) fail('OBJECT_DATA_INVALID', '上游返回的数据不是对象或数组');
  return record;
}

function resultText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .map(item => (item && typeof item.text === 'string' ? item.text : ''))
    .join('\n')
    .trim();
}

function parseResult(result) {
  if (result && result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = resultText(result);
  if (!text) fail('OBJECT_UPSTREAM_ERROR', '上游 MCP 工具未返回内容');
  try {
    return JSON.parse(text);
  } catch {
    fail('OBJECT_UPSTREAM_ERROR', '上游 MCP 工具返回了非 JSON 内容');
  }
}

function normalizeError(error) {
  if (error && typeof error === 'object' && /^(OBJECT_|SEARCH_)/.test(String(error.code || ''))) {
    return error;
  }
  const message = cleanText(error && error.message ? error.message : String(error)) || '未知错误';
  if (/(?:^|\D)(401|403)(?:\D|$)|unauthori[sz]ed|forbidden|invalid[_ ]token|access token|oauth/i.test(message)) {
    return Object.assign(new Error(`Global Database 授权失败或已过期：${message}`), { code: 'OBJECT_AUTH_REQUIRED' });
  }
  return Object.assign(new Error(message), { code: 'OBJECT_UPSTREAM_ERROR' });
}

async function callTool(name, args, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(name, args);
  } catch (error) {
    throw normalizeError(error);
  }
  if (result && result.isError) {
    const detail = cleanText(resultText(result)) || '未知错误';
    throw new Error(`上游 MCP 工具 ${name} 调用失败：${detail}`);
  }
  return parseResult(result);
}

function ref(address) {
  return PREFIX + address;
}

function companyRef(id) {
  return ref(`company=id:${encodeURIComponent(id)}`);
}

function decodePart(text) {
  try {
    return decodeURIComponent(text).trim();
  } catch {
    fail('OBJECT_INVALID_REF', '地址编码无效');
  }
}

function parseLocator(raw) {
  const index = raw.indexOf(':');
  if (index <= 0) fail('OBJECT_INVALID_REF', '定位地址必须为 id:<id> 或 website:<domain>');
  const kind = raw.slice(0, index);
  const value = decodePart(raw.slice(index + 1));
  if (kind !== 'id' && kind !== 'website') fail('OBJECT_INVALID_REF', `不支持的定位类型 ${kind}`);
  if (!value || value.length > 512) fail('OBJECT_INVALID_REF', '定位值无效');
  return { kind, value };
}

function companyIdsFrom(payload) {
  const ids = [];
  for (const row of rowsFrom(payload)) {
    const id = entityId(row);
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

async function resolveCompanyId(locator, ctx) {
  if (locator.kind === 'id') return locator.value;
  const payload = await callTool('get_company_by_website', { website: locator.value }, ctx);
  const ids = companyIdsFrom(payload);
  if (ids.length === 0) fail('OBJECT_NOT_FOUND', '未找到该官网域名对应的公司');
  if (ids.length > 1) fail('OBJECT_AMBIGUOUS', '该官网域名对应多家公司，请使用 company=id:<company_id> 明确指定');
  return ids[0];
}

function companyLinks(id) {
  const encoded = encodeURIComponent(id);
  const links = {};
  for (const [type, spec] of Object.entries(RELATED)) {
    links[type] = { ref: ref(`${type}=id:${encoded}`), text: spec.label };
  }
  return links;
}

async function resolveCompany(rawLocator, ctx) {
  const locator = parseLocator(rawLocator);
  const id = await resolveCompanyId(locator, ctx);
  const payload = await callTool('get_company_details', { company_id: id }, ctx);
  if (isEmptyPayload(payload)) fail('OBJECT_NOT_FOUND', `未找到公司 ${id}`);
  return { type: 'company', data: objectData(payload), links: companyLinks(id) };
}

async function resolveRelated(type, rawLocator, ctx) {
  const locator = parseLocator(rawLocator);
  const id = await resolveCompanyId(locator, ctx);
  const spec = RELATED[type];
  const payload = await callTool(spec.tool, { company_id: id }, ctx);
  if (isEmptyPayload(payload)) fail('OBJECT_NOT_FOUND', `未找到公司 ${id} 的${spec.label}`);
  return {
    type,
    data: objectData(payload),
    links: {
      company: { ref: companyRef(id), text: '公司档案' }
    }
  };
}

function parseText(value, key) {
  const text = String(value).trim();
  if (!text || text.length > 500) fail('OBJECT_INVALID_REF', `参数 ${key} 不能为空且长度不能超过 500`);
  return text;
}

function parseCountries(value) {
  const list = String(value)
    .split(',')
    .map(item => item.trim().toUpperCase())
    .filter(Boolean);
  if (!list.length || list.some(item => !/^[A-Z]{2}$/.test(item))) {
    fail('OBJECT_INVALID_REF', 'location_countries 必须是逗号分隔的两位国家代码');
  }
  return [...new Set(list)];
}

function parseCurrency(value) {
  const text = String(value).trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(text)) fail('OBJECT_INVALID_REF', 'financial_turnover_currency 必须是三位货币代码');
  return text;
}

function parseNumber(value, integer, key) {
  const text = String(value).trim();
  const pattern = integer ? /^\d+$/ : /^\d+(?:\.\d+)?$/;
  if (!pattern.test(text)) {
    fail('OBJECT_INVALID_REF', `参数 ${key} 必须是非负${integer ? '整数' : '数字'}`);
  }
  const number = Number(text);
  if (!Number.isFinite(number) || (integer && !Number.isSafeInteger(number))) {
    fail('OBJECT_INVALID_REF', `参数 ${key} 数值无效`);
  }
  return number;
}

function parsePage(value) {
  const number = parseNumber(value, true, 'page');
  if (number < 1 || number > 100000) fail('OBJECT_INVALID_REF', 'page 必须在 1 到 100000 之间');
  return number;
}

function parsePerPage(value) {
  const number = parseNumber(value, true, 'per_page');
  if (number < 1 || number > 50) fail('OBJECT_INVALID_REF', 'per_page 必须在 1 到 50 之间');
  return number;
}

const PARAM_PARSERS = {
  name: value => parseText(value, 'name'),
  industry_keyword: value => parseText(value, 'industry_keyword'),
  location_countries: parseCountries,
  financial_turnover_currency: parseCurrency,
  employees_gte: value => parseNumber(value, true, 'employees_gte'),
  employees_lte: value => parseNumber(value, true, 'employees_lte'),
  turnover_gte: value => parseNumber(value, false, 'turnover_gte'),
  turnover_lte: value => parseNumber(value, false, 'turnover_lte'),
  page: parsePage,
  per_page: parsePerPage
};

function parseProspectingQuery(queryString) {
  const params = new URLSearchParams(queryString);
  const args = {};
  const seen = new Set();
  for (const [key, value] of params) {
    if (seen.has(key)) fail('OBJECT_INVALID_REF', `筛选参数重复：${key}`);
    seen.add(key);
    const parser = PARAM_PARSERS[key];
    if (typeof parser !== 'function') fail('OBJECT_INVALID_REF', `未知筛选参数：${key}`);
    args[key] = parser(value);
  }
  if (args.page === undefined) args.page = 1;
  if (args.per_page === undefined) args.per_page = 20;
  if (!FILTER_KEYS.some(key => args[key] !== undefined)) {
    fail('OBJECT_INVALID_REF', '公司集合至少需要一个筛选条件');
  }
  return args;
}

function filterOnly(args) {
  const filters = {};
  for (const key of FILTER_KEYS) {
    if (args[key] !== undefined) filters[key] = args[key];
  }
  return filters;
}

function buildCompaniesRef(args) {
  const parts = [];
  for (const key of FILTER_KEYS) {
    const value = args[key];
    if (value === undefined) continue;
    const text = Array.isArray(value) ? value.join(',') : String(value);
    parts.push(`${key}=${encodeURIComponent(text)}`);
  }
  parts.push(`page=${encodeURIComponent(String(args.page))}`);
  parts.push(`per_page=${encodeURIComponent(String(args.per_page))}`);
  return ref(`companies?${parts.join('&')}`);
}

function candidateText(row) {
  const name = entityName(row) || `公司 ${entityId(row)}`;
  const country = firstScalar(row.country_code, row.country, row.country_name, row.countryCode);
  const registration = firstScalar(row.registration_number, row.company_number, row.registrationNumber);
  const extra = [country, registration].filter(Boolean).join(' ');
  return cleanText(extra ? `${name} ${extra}` : name);
}

function buildCompanyItems(rows) {
  const items = [];
  for (const row of rows) {
    const id = entityId(row);
    if (!id) continue;
    items.push({ ref: companyRef(id), text: candidateText(row) });
  }
  return items;
}

function pageLinks(args, total, rowCount) {
  const links = {};
  if (args.page > 1) {
    links.prev = {
      ref: buildCompaniesRef({ ...args, page: args.page - 1 }),
      text: '上一页'
    };
  }
  const hasMore = total !== null ? args.page * args.per_page < total : rowCount >= args.per_page;
  if (hasMore) {
    links.next = {
      ref: buildCompaniesRef({ ...args, page: args.page + 1 }),
      text: '下一页'
    };
  }
  return links;
}

async function resolveCompanies(queryString, ctx) {
  const args = parseProspectingQuery(queryString);
  const payload = await callTool('prospecting', args, ctx);
  const rows = rowsFrom(payload);
  const items = buildCompanyItems(rows);
  if (rows.length > 0 && items.length === 0) {
    fail('OBJECT_DATA_INVALID', '上游公司候选缺少可引用的公司标识');
  }
  const total = readTotal(payload);
  return {
    type: 'companies',
    data: {
      items,
      total,
      page: args.page,
      per_page: args.per_page,
      filters: filterOnly(args)
    },
    links: pageLinks(args, total, rows.length)
  };
}

function isWebQuery(query) {
  return /^(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?:\/\S*)?$/i.test(query);
}

async function runSearch(query, options, ctx) {
  const text = cleanText(query);
  if (!text) fail('SEARCH_INVALID_QUERY', '搜索查询不能为空');
  const requested = Number(options && options.recallLimit);
  const limit = Number.isFinite(requested) && requested > 0
    ? Math.max(1, Math.min(Math.floor(requested), 25))
    : 10;
  const payload = isWebQuery(text)
    ? await callTool('get_company_by_website', { website: text }, ctx)
    : await callTool('prospecting', { name: text, page: 1, per_page: limit }, ctx);
  const rows = rowsFrom(payload);
  const results = [];
  const seen = new Set();
  for (const row of rows) {
    const id = entityId(row);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    results.push({ ref: companyRef(id), text: candidateText(row) });
    if (results.length >= limit) break;
  }
  if (rows.length > 0 && results.length === 0) {
    fail('OBJECT_DATA_INVALID', '上游搜索候选缺少可引用的公司标识');
  }
  return results;
}

export async function resolve(address, { signal, version }, ctx) {
  try {
    if (typeof address !== 'string') fail('OBJECT_INVALID_REF', '地址必须是字符串');
    if (address.startsWith('companies?')) {
      return await resolveCompanies(address.slice('companies?'.length), ctx);
    }
    const matched = /^(company|registry|financials|ownership|digital)=(.+)$/.exec(address);
    if (!matched) fail('OBJECT_INVALID_REF', '未知的 Global Database 地址');
    if (matched[1] === 'company') return await resolveCompany(matched[2], ctx);
    return await resolveRelated(matched[1], matched[2], ctx);
  } catch (error) {
    throw normalizeError(error);
  }
}

export const engine = {
  id: 'gateway.search:global-database',
  group: 'gateway.search',
  name: 'global-database',
  displayName: 'Global Database 公司搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['tesco.com', 'Tesco PLC']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const results = await runSearch(query, options, ctx);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        const normalized = normalizeError(error);
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: 'api',
            message: cleanText(normalized.message) || '搜索失败'
          }
        };
      }
    }
  }
};
