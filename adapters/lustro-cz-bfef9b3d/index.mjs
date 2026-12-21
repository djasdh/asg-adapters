const ADAPTER_ID = 'lustro-cz-bfef9b3d';

const ICO_KEYS = ['ico', 'ICO', 'IČO', 'ico_firmy', 'ico_subjektu'];
const ICO_CONTAINERS = ['firma', 'company', 'subjekt', 'profil', 'data'];
const ROW_KEYS = ['items', 'results', 'rows', 'data', 'firmy', 'companies', 'smlouvy', 'contracts', 'seznam'];

function fail(message, code) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function errorMessage(error) {
  return String(error && error.message ? error.message : error || '上游调用失败');
}

function isAuthError(message) {
  return /401|403|unauthor|auth|login|premium|subscription|předplat/i.test(message);
}

function upstreamFailure(message) {
  fail(message, isAuthError(message) ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR');
}

function textParts(result) {
  if (!result || !Array.isArray(result.content)) return '';
  const texts = [];
  for (const part of result.content) {
    if (part && part.type === 'text' && typeof part.text === 'string') texts.push(part.text);
  }
  return texts.join('\n');
}

function decodePayload(result) {
  if (!result || typeof result !== 'object') fail('上游返回为空', 'UPSTREAM_ERROR');
  if (result.isError) upstreamFailure(textParts(result) || '上游工具报错');
  if (result.structuredContent !== undefined) return result.structuredContent;
  const text = textParts(result);
  if (!text.trim()) fail('上游未返回内容', 'UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    fail('上游响应不是 JSON', 'UPSTREAM_ERROR');
  }
}

async function callTool(ctx, name, args) {
  let result;
  try {
    result = await ctx.mcp.call(name, args);
  } catch (error) {
    upstreamFailure(errorMessage(error));
  }
  return decodePayload(result);
}

function rowsOf(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  for (const key of ROW_KEYS) {
    const value = payload[key];
    if (Array.isArray(value)) return value;
    if (value && typeof value === 'object') {
      const nested = rowsOf(value);
      if (nested.length) return nested;
    }
  }
  return [];
}

function asIco(value) {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim();
  if (!/^\d{1,8}$/.test(raw)) return null;
  return raw.padStart(8, '0');
}

function icoOf(value, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 2) return null;
  for (const key of ICO_KEYS) {
    const ico = asIco(value[key]);
    if (ico) return ico;
  }
  for (const key of ICO_CONTAINERS) {
    const ico = icoOf(value[key], depth + 1);
    if (ico) return ico;
  }
  return null;
}

function scalarText(value, depth = 0) {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  if (value && typeof value === 'object' && depth < 2) {
    for (const key of ['nazev', 'název', 'name', 'text', 'hodnota', 'value']) {
      const found = scalarText(value[key], depth + 1);
      if (found) return found;
    }
  }
  return '';
}

function fieldText(row, keys) {
  if (!row || typeof row !== 'object') return '';
  for (const key of keys) {
    const text = scalarText(row[key]);
    if (text) return text;
  }
  return '';
}

function candidateText(row, ico) {
  const name = fieldText(row, ['nazev', 'název', 'name', 'nazev_firmy', 'firma', 'title']);
  const place = fieldText(row, ['adresa', 'sidlo', 'sídlo', 'address', 'misto', 'místo']);
  const parts = [];
  if (name) parts.push(name);
  parts.push(`IČO ${ico}`);
  if (place) parts.push(place);
  return parts.join(' · ').replace(/\s+/g, ' ').slice(0, 600);
}

function recallLimit(options) {
  const requested = Number(options && options.recallLimit);
  if (!Number.isFinite(requested) || requested <= 0) return 10;
  return Math.min(Math.floor(requested), 30);
}

function addCandidate(results, seen, row, limit) {
  if (results.length >= limit || !row || typeof row !== 'object') return;
  const ico = icoOf(row);
  if (!ico || seen.has(ico)) return;
  seen.add(ico);
  results.push({
    ref: `${ADAPTER_ID}@company=${ico}`,
    text: candidateText(row, ico)
  });
}

async function runSearch(query, options, ctx) {
  const started = Date.now();
  try {
    const q = String(query ?? '').trim();
    if (!q) fail('搜索词不能为空', 'INVALID_QUERY');
    const payload = await callTool(ctx, 'hledat', { dotaz: q });
    const rows = rowsOf(payload);
    const limit = recallLimit(options);
    const results = [];
    const seen = new Set();
    for (const row of rows) {
      if (results.length >= limit) break;
      addCandidate(results, seen, row, limit);
    }
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: errorMessage(error) }
    };
  }
}

export const engine = {
  id: 'gateway.search:lustro-cz',
  group: 'gateway.search',
  name: 'lustro-cz',
  displayName: 'Lustro.cz 企业检索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Alza', '27082440']
    }
  ],
  runtime: { kind: 'search', search: runSearch }
};

function missingPayload(value) {
  if (value === null || value === undefined) return true;
  if (typeof value === 'string') return !value.trim();
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object') return Object.keys(value).length === 0;
  return false;
}

async function readCompany(ico, ctx) {
  const data = await callTool(ctx, 'profil_firmy', { ico });
  if (missingPayload(data) || data.found === false || data.nalezeno === false) {
    fail('未找到对应公司', 'OBJECT_NOT_FOUND');
  }
  const actual = icoOf(data);
  if (actual && actual !== ico) fail('上游返回了其他公司', 'OBJECT_NOT_FOUND');
  return { type: 'company', data };
}

async function readContract(ico, index, ctx) {
  if (!Number.isSafeInteger(index) || index < 0) fail('合同序号无效', 'OBJECT_INVALID_REF');
  const payload = await callTool(ctx, 'smlouvy_firmy', { ico });
  const rows = rowsOf(payload);
  if (index >= rows.length) fail('合同不存在', 'OBJECT_NOT_FOUND');
  const data = rows[index];
  if (data === null || data === undefined) fail('合同不存在', 'OBJECT_NOT_FOUND');
  return {
    type: 'contract',
    data,
    links: {
      company: {
        ref: `${ADAPTER_ID}@company=${ico}`,
        text: `公司 IČO ${ico}`
      }
    }
  };
}

export async function resolve(address, _options, ctx) {
  const company = /^company=(\d{8})$/.exec(String(address));
  if (company) return readCompany(company[1], ctx);
  const contract = /^contract=(\d{8}):(\d+)$/.exec(String(address));
  if (contract) return readContract(contract[1], Number(contract[2]), ctx);
  fail('未知对象地址', 'OBJECT_INVALID_REF');
}
