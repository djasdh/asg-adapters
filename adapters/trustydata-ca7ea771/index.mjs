const ADAPTER_ID = 'trustydata-ca7ea771';

const ADDRESS_LABEL_KEYS = ['label', 'formatted_address', 'full_address', 'address', 'name', 'libelle', 'nom'];
const COMPANY_NAME_KEYS = ['name', 'company_name', 'raison_sociale', 'denomination', 'label', 'nom'];
const COMPANY_ADDRESS_KEYS = ['address', 'full_address', 'adresse', 'label'];
const COMPANY_ID_KEYS = ['siren', 'siret', 'company_siren', 'company_siret', 'id'];
const COMPANY_NESTED_KEYS = ['company', 'establishment', 'etablissement', 'siege'];
const RESULT_ARRAY_KEYS = ['results', 'items', 'addresses', 'companies', 'establishments', 'matches', 'records', 'suggestions', 'data'];
const LIST_KEYS = ['results', 'matches', 'addresses'];

function cleanText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function notFound(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_NOT_FOUND' });
}

function isCompanyId(value) {
  const okType = typeof value === 'string' || typeof value === 'number';
  return okType && /^\d{9}(\d{5})?$/.test(String(value).trim());
}

function pickText(item, keys) {
  for (const key of keys) {
    const value = item[key];
    if (typeof value === 'string' && value.trim()) return cleanText(value);
  }
  return '';
}

function textOf(result) {
  if (!Array.isArray(result?.content)) return '';
  const joined = result.content.map(part => (typeof part?.text === 'string' ? part.text : '')).join(' ');
  return cleanText(joined).slice(0, 300);
}

function parseResult(result) {
  if (result?.structuredContent != null) return result.structuredContent;
  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content.map(part => (typeof part?.text === 'string' ? part.text : '')).join('').trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function callJson(ctx, name, args, signal) {
  const result = signal
    ? await ctx.mcp.call(name, args, { signal })
    : await ctx.mcp.call(name, args);
  if (result?.isError) {
    throw new Error(textOf(result) || `上游工具 ${name} 调用失败`);
  }
  return parseResult(result);
}

function itemsOf(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return [];
  for (const key of RESULT_ARRAY_KEYS) {
    if (Array.isArray(data[key])) return data[key];
  }
  if (data.result && typeof data.result === 'object') return itemsOf(data.result);
  return [];
}

function hasNoAddressPayload(data) {
  const flagged = data.found === false || data.valid === false || ('result' in data && data.result == null);
  if (flagged) return true;
  const lists = LIST_KEYS.map(key => data[key]).filter(Array.isArray);
  return lists.length > 0 && lists.every(list => list.length === 0);
}

function isEmptyAddress(data) {
  if (data == null || (Array.isArray(data) && data.length === 0)) return true;
  if (typeof data !== 'object' || Array.isArray(data)) return false;
  return hasNoAddressPayload(data);
}

async function resolveAddress(raw, ctx, signal) {
  const address = raw.trim();
  if (address.length < 3 || address.length > 300) throw invalidRef('地址为空或长度不合法');
  const data = await callJson(ctx, 'verify_address', { address }, signal);
  if (isEmptyAddress(data)) throw notFound('未在 BAN 参考库中找到该地址');
  return { type: 'address', data };
}

function identifierOf(item) {
  if (!item || typeof item !== 'object') return '';
  for (const key of COMPANY_ID_KEYS) {
    if (isCompanyId(item[key])) return String(item[key]).trim();
  }
  for (const key of COMPANY_NESTED_KEYS) {
    const found = identifierOf(item[key]);
    if (found) return found;
  }
  return '';
}

function sameCompany(item, id) {
  if (!item || typeof item !== 'object') return false;
  if (COMPANY_ID_KEYS.some(key => item[key] != null && String(item[key]) === id)) return true;
  return COMPANY_NESTED_KEYS.some(key => sameCompany(item[key], id));
}

async function resolveCompany(raw, ctx, signal) {
  const id = raw.trim();
  if (!isCompanyId(id)) throw invalidRef('企业引用必须是 9 位 SIREN 或 14 位 SIRET');
  const data = await callJson(ctx, 'search_company', { query: id }, signal);
  const hit = itemsOf(data).find(item => sameCompany(item, id));
  if (!hit) throw notFound('未在 SIRENE 检索结果中找到该编号');
  return { type: 'company', data: hit };
}

export async function resolve(address, { signal } = {}, ctx) {
  const match = /^([a-z]+)=(.+)$/.exec(String(address ?? ''));
  if (!match) throw invalidRef('未知地址格式');
  if (match[1] === 'address') return resolveAddress(match[2], ctx, signal);
  if (match[1] === 'company') return resolveCompany(match[2], ctx, signal);
  throw invalidRef('不支持的对象类型');
}

function addressRow(item) {
  const label = typeof item === 'string' ? cleanText(item) : pickText(item || {}, ADDRESS_LABEL_KEYS);
  if (!label) return null;
  return {
    ref: `${ADAPTER_ID}@address=${label}`,
    text: label.slice(0, 500)
  };
}

function companyText(item, id) {
  const name = pickText(item, COMPANY_NAME_KEYS);
  const address = pickText(item, COMPANY_ADDRESS_KEYS);
  const parts = [name, `SIREN/SIRET ${id}`, address && address !== name ? address : ''];
  const body = parts.filter(Boolean).join(' · ');
  return cleanText(body || `法国企业 ${id}`).slice(0, 500);
}

function companyRow(item) {
  const id = identifierOf(item);
  if (!id) return null;
  return {
    ref: `${ADAPTER_ID}@company=${id}`,
    text: companyText(item, id)
  };
}

function addressRows(data) {
  return itemsOf(data).map(addressRow).filter(Boolean);
}

function companyRows(data) {
  return itemsOf(data).map(companyRow).filter(Boolean);
}

function errorMessage(reason) {
  return cleanText(reason?.message ?? reason ?? '未知错误').slice(0, 300) || '未知错误';
}

function settledRows(settled, mapper, errors) {
  if (settled.status === 'rejected') {
    errors.push(errorMessage(settled.reason));
    return [];
  }
  return mapper(settled.value).slice(0, 10);
}

function interleave(first, second) {
  const out = [];
  const size = Math.max(first.length, second.length);
  for (let index = 0; index < size; index += 1) {
    if (index < first.length) out.push(first[index]);
    if (index < second.length) out.push(second[index]);
  }
  return out;
}

async function gather(ctx, query, signal) {
  const [addressCall, companyCall] = await Promise.allSettled([
    callJson(ctx, 'search_address', { query }, signal),
    callJson(ctx, 'search_company', { query }, signal)
  ]);
  const errors = [];
  const addresses = settledRows(addressCall, addressRows, errors);
  const companies = settledRows(companyCall, companyRows, errors);
  return { results: interleave(addresses, companies), errors };
}

function trimResults(results, recallLimit) {
  const requested = Number(recallLimit);
  const limit = Number.isFinite(requested) && requested > 0 ? Math.min(Math.floor(requested), 30) : 10;
  return results.slice(0, limit);
}

async function runSearch(query, options, ctx) {
  const started = Date.now();
  const text = cleanText(query);
  if (!text) {
    return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message: '查询不能为空' } };
  }
  const gathered = await gather(ctx, text, options?.signal);
  if (gathered.errors.length === 2) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: gathered.errors.join('；') }
    };
  }
  return {
    ok: true,
    latencyMs: Date.now() - started,
    results: trimResults(gathered.results, options?.recallLimit)
  };
}

export const engine = {
  id: 'gateway.search:trustydata-ca7ea771',
  group: 'gateway.search',
  name: 'trustydata-ca7ea771',
  displayName: 'TrustyData 法国地址与企业检索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['1 rue de la Paix, 75002 Paris', 'Renault 441639465', 'boulangerie Lyon']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      return runSearch(query, options, ctx);
    }
  }
};
