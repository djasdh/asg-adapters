const ADAPTER_ID = 'china-company-registry-uscc-lookup-d8b9e119';
const GET_SOURCE = 'china_company_registry_get_company';
const SEARCH_SOURCE = 'china_company_registry_search_companies';
const REF_PATTERN = /^company=(?:CN)?([0-9A-Z]{18})$/i;
const USCC_PATTERN = /^(?:CN)?([0-9A-Z]{18})$/i;
const COMPANY_FIELDS = [
  'id', 'companyId', 'company_id', 'uscc', 'unifiedSocialCreditCode',
  'creditCode', 'name', 'companyName', 'company_name', 'englishName', 'chineseName'
];
const WRAPPER_FIELDS = ['company', 'result', 'data', 'record', 'profile'];

function errorWithCode(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function errorCode(text) {
  if (/(?:unauth|forbidden|oauth|token|sign\s*in|log\s*in|401|403)/i.test(text)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/(?:not\s*found|no\s+such|does\s+not\s+exist|no\s+compan|不存在|未找到|查无)/i.test(text)) {
    return 'OBJECT_NOT_FOUND';
  }
  return '';
}

function contentText(response) {
  const blocks = Array.isArray(response && response.content) ? response.content : [];
  return blocks
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
    .trim();
}

function upstreamError(response, fallback) {
  const text = contentText(response) || fallback || '上游调用失败';
  return errorWithCode(text, errorCode(text) || undefined);
}

async function callSource(ctx, source, args) {
  try {
    return await ctx.mcp.call(source, args);
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    const code = errorCode(message);
    if (code) throw errorWithCode(message, code);
    throw error;
  }
}

function readPayload(response) {
  if (response.structuredContent !== undefined && response.structuredContent !== null) {
    return response.structuredContent;
  }
  const text = contentText(response);
  if (!text) throw new Error('上游未返回内容');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function unwrapCompany(value) {
  let current = value;
  for (let depth = 0; depth < 4 && isObject(current); depth += 1) {
    if (COMPANY_FIELDS.some((key) => key in current)) return current;
    const wrapper = WRAPPER_FIELDS.find((key) => isObject(current[key]));
    if (!wrapper) break;
    current = current[wrapper];
  }
  if (isObject(current)) return current;
  throw new Error('上游返回的企业资料格式无效');
}

function findList(value, depth = 0) {
  if (Array.isArray(value)) return value;
  if (!value) return null;
  if (typeof value !== 'object') return null;
  if (depth > 3) return null;
  for (const key of ['results', 'companies', 'items', 'records', 'data', 'hits']) {
    const list = findList(value[key], depth + 1);
    if (list !== null) return list;
  }
  return null;
}

function companyId(item) {
  if (!item || typeof item !== 'object') return null;
  const candidates = [
    item.id, item.companyId, item.company_id, item.uscc,
    item.unifiedSocialCreditCode, item.unified_social_credit_code,
    item.creditCode, item.credit_code
  ];
  for (const raw of candidates) {
    if (typeof raw !== 'string') continue;
    const match = USCC_PATTERN.exec(raw.replace(/\s+/g, ''));
    if (match) return `CN${match[1].toUpperCase()}`;
  }
  return null;
}

function textField(item, keys) {
  for (const key of keys) {
    const value = item[key];
    if (typeof value === 'string' && value.trim()) {
      return value.replace(/\s+/g, ' ').trim();
    }
  }
  return '';
}

function companySummary(item) {
  const id = companyId(item);
  if (!id) return null;
  const cn = textField(item, ['chineseName', 'chinese_name', 'nameCn', 'name_cn']);
  const en = textField(item, [
    'englishName', 'english_name', 'nameEn', 'name_en', 'name', 'companyName', 'company_name'
  ]);
  const date = textField(item, [
    'establishmentDate', 'establishment_date', 'established', 'founded',
    'foundedAt', 'founded_at', 'registrationDate', 'registration_date'
  ]);
  const parts = [];
  if (cn) parts.push(cn);
  if (en && en !== cn) parts.push(en);
  parts.push(`USCC ${id.slice(2)}`);
  if (date) parts.push(`成立 ${date}`);
  return { ref: `${ADAPTER_ID}@company=${id}`, text: parts.join(' | ') };
}

function recallLimit(options) {
  const value = Number(options && options.recallLimit);
  if (!Number.isFinite(value) || value <= 0) return 10;
  return Math.min(Math.floor(value), 50);
}

function searchFailure(startedAt, message) {
  return {
    ok: false,
    latencyMs: Date.now() - startedAt,
    error: { kind: 'api', message }
  };
}

function isAborted(signal) {
  return Boolean(signal && signal.aborted);
}

function errorMessage(error, fallback) {
  return error && error.message ? error.message : fallback;
}

function companyRefId(address) {
  const match = REF_PATTERN.exec(String(address || '').trim());
  if (!match) {
    throw errorWithCode('无效的企业引用，应为 company=CN<18位统一社会信用代码>', 'OBJECT_INVALID_REF');
  }
  return `CN${match[1].toUpperCase()}`;
}

export async function resolve(address, context, ctx) {
  const id = companyRefId(address);
  const response = await callSource(ctx, GET_SOURCE, { id });
  if (response.isError) throw upstreamError(response, '读取企业资料失败');
  const data = unwrapCompany(readPayload(response));
  return { type: 'company', data };
}

async function search(query, options, ctx) {
  const startedAt = Date.now();
  try {
    const q = String(query ?? '').trim();
    if (!q) return searchFailure(startedAt, '查询词不能为空');
    if (isAborted(options && options.signal)) return searchFailure(startedAt, '查询已取消');
    const response = await callSource(ctx, SEARCH_SOURCE, { query: q });
    if (response.isError) {
      return searchFailure(startedAt, contentText(response) || '上游搜索失败');
    }
    const payload = readPayload(response);
    const results = (findList(payload) || [])
      .map(companySummary)
      .filter(Boolean)
      .slice(0, recallLimit(options));
    return { ok: true, latencyMs: Date.now() - startedAt, results };
  } catch (error) {
    return searchFailure(startedAt, errorMessage(error, '上游搜索失败'));
  }
}

export const engine = {
  id: 'gateway.search:china-company-registry-uscc-lookup-d8b9e119',
  group: 'gateway.search',
  name: 'china-company-registry-uscc-lookup-d8b9e119',
  displayName: '中国企业登记与 USCC 查询',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Ningbo Trading', '深圳 电子']
    }
  ],
  runtime: { kind: 'search', search }
};
