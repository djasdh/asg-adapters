const ADAPTER = 'sec-form-d-crypto-etf-intelligence-73430655';
const SAMPLE_REF = `${ADAPTER}@crypto_delta_sample=current`;

const SRC = Object.freeze({
  preview: 'sec_formd_preview_operating_startups',
  cryptoSample: 'sec_formd_crypto_filing_delta_sample',
  getFormd: 'sec_formd_get_formd_filing',
  companyHistory: 'sec_formd_get_company_formd_history',
  cryptoEtf: 'sec_formd_get_crypto_etf_filings',
  searchFormd: 'sec_formd_search_formd_filings',
});

const FILING_KEY = /^(?:accession(?:Number|_number|No|_no)?|formType|form_type|filingDate|filing_date|filedAt|filed_at|primaryDoc(?:ument)?|primary_doc|form)$/i;
const ACCESSION_KEY = /^(?:accession|accessionNumber|accession_number|accessionNo|accession_no)$/i;
const CIK_KEY = /^(?:cik|companyCik|company_cik|issuerCik|issuer_cik)$/i;
const NAME_KEY = /^(?:companyName|company_name|entityName|entity_name|issuerName|issuer_name)$/i;
const FORM_KEY = /^(?:formType|form_type|form)$/i;
const DATE_KEY = /^(?:filingDate|filing_date|filedAt|filed_at)$/i;
const STATE_KEY = /^(?:state|stateOrCountry|state_or_country)$/i;
const AMOUNT_KEY = /^(?:amountSold|amount_sold|totalAmountSold|total_amount_sold)$/i;

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isPrimitiveText(value) {
  return typeof value === 'string' || typeof value === 'number';
}

function coded(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function invalidRef(message) {
  return coded('OBJECT_INVALID_REF', message);
}

function oneLine(value, max = 600) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function primitiveText(value, max = 120) {
  if (!isPrimitiveText(value)) return null;
  return oneLine(value, max) || null;
}

function safeJson(value) {
  try {
    return JSON.stringify(value);
  } catch {
    return '';
  }
}

function textOf(row, fallback = 'SEC 文件') {
  const keys = [NAME_KEY, FORM_KEY, DATE_KEY, STATE_KEY, AMOUNT_KEY];
  const pieces = keys
    .map((key) => primitiveText(searchKey(row, key)))
    .filter(Boolean);
  if (!pieces.length) return oneLine(safeJson(row), 500) || fallback;
  return oneLine(pieces.join(' · '), 500);
}

function looksFiling(value) {
  return isObject(value) && Object.keys(value).some((key) => FILING_KEY.test(key));
}

function filingArray(value) {
  return Array.isArray(value) && value.some(looksFiling) ? value : null;
}

function findFilingArray(value, depth = 0) {
  if (depth > 6) return null;
  const direct = filingArray(value);
  if (direct) return direct;
  if (!isObject(value)) return null;
  for (const child of Object.values(value)) {
    const found = findFilingArray(child, depth + 1);
    if (found) return found;
  }
  return null;
}

function extractRows(payload) {
  if (looksFiling(payload)) return [payload];
  const found = findFilingArray(payload);
  return Array.isArray(found) ? found.filter(isObject) : [];
}

function childValues(value) {
  if (Array.isArray(value)) return value;
  if (isObject(value)) return Object.values(value);
  return [];
}

function ownPrimitive(value, keyRe) {
  if (!isObject(value)) return undefined;
  for (const [key, val] of Object.entries(value)) {
    if (keyRe.test(key) && isPrimitiveText(val)) return val;
  }
  return undefined;
}

function searchKey(value, keyRe, depth = 0) {
  if (depth > 6) return undefined;
  const own = ownPrimitive(value, keyRe);
  if (own !== undefined) return own;
  for (const child of childValues(value)) {
    const hit = searchKey(child, keyRe, depth + 1);
    if (hit !== undefined) return hit;
  }
  return undefined;
}

function accessionOf(row) {
  const value = searchKey(row, ACCESSION_KEY);
  return isPrimitiveText(value) ? String(value).trim() || null : null;
}

function cikOf(row) {
  const value = searchKey(row, CIK_KEY);
  if (value === undefined) return null;
  const digits = String(value).replace(/\D/g, '');
  return digits || null;
}

function mcpText(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  const block = blocks.find((item) => item?.type === 'text' && typeof item.text === 'string');
  return block ? block.text : '';
}

function decodeResult(result) {
  if (result?.structuredContent != null) return result.structuredContent;
  const text = mcpText(result);
  if (!text) throw coded('OBJECT_UPSTREAM_ERROR', '上游响应缺少可解析内容');
  try {
    return JSON.parse(text);
  } catch {
    throw coded('OBJECT_UPSTREAM_ERROR', '上游文本响应不是有效 JSON');
  }
}

function isAuthMessage(message) {
  return /(?:401|402|403|payment|x402|api[-_ ]?key|unauthori[sz]ed|forbidden|credential)/i.test(message);
}

function upstreamError(source, rawMessage, auth) {
  const detail = oneLine(rawMessage || '未知错误', 300);
  if (auth && isAuthMessage(detail)) return coded('OBJECT_AUTH_REQUIRED', `需要有效凭据：${detail}`);
  return coded('OBJECT_UPSTREAM_ERROR', `上游 ${source} 失败：${detail}`);
}

async function callUpstream(ctx, source, args, { auth = false } = {}) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    throw upstreamError(source, error?.message || error, auth);
  }
  if (result?.isError) throw upstreamError(source, mcpText(result) || '工具返回错误', auth);
  return decodeResult(result);
}

function toObjectData(payload, key) {
  return isObject(payload) ? payload : { [key]: payload };
}

function parseAddress(address) {
  const raw = typeof address === 'string' ? address.trim() : '';
  const separator = raw.indexOf('=');
  if (separator <= 0) throw invalidRef('地址缺少对象类型或标识');
  const type = raw.slice(0, separator);
  const id = raw.slice(separator + 1).trim();
  if (!id) throw invalidRef('地址缺少对象标识');
  return { type, id };
}

function isAccession(value) {
  return /^[0-9A-Za-z-]{6,32}$/.test(value);
}

function accessionRef(type, row) {
  const accession = accessionOf(row);
  return accession ? `${ADAPTER}@${type}=${accession}` : null;
}

function previewRef(row) {
  return accessionRef('formd_preview_filing', row);
}

function paidRef(row) {
  return accessionRef('formd_filing', row);
}

function sampleRef() {
  return SAMPLE_REF;
}

function rowToPreviewItem(row) {
  const ref = previewRef(row);
  return ref ? { ref, text: textOf(row) } : null;
}

function findLatestFiling(rows) {
  return rows.find((row) => accessionOf(row)) || null;
}

async function latestAccession(ctx) {
  const rows = extractRows(await callUpstream(ctx, SRC.preview, { limit: 5 }));
  const row = findLatestFiling(rows);
  const accession = row ? accessionOf(row) : null;
  if (!accession) throw coded('OBJECT_NOT_FOUND', '最新预览中没有可用 accession');
  return accession;
}

async function latestCik(ctx) {
  const rows = extractRows(await callUpstream(ctx, SRC.preview, { limit: 5 }));
  const row = rows.find((item) => cikOf(item));
  const cik = row ? cikOf(row) : null;
  if (!cik) throw coded('OBJECT_NOT_FOUND', '最新预览中没有可用 CIK');
  return cik;
}

async function resolvePreview(id, ctx) {
  if (id !== 'latest') throw invalidRef('formd_preview 仅支持 latest');
  const payload = await callUpstream(ctx, SRC.preview, { limit: 5 });
  const rows = extractRows(payload);
  const items = rows.map(rowToPreviewItem).filter(Boolean);
  if (rows.length > 0 && items.length === 0) {
    throw coded('OBJECT_UPSTREAM_ERROR', '上游预览记录缺少可用的 accession');
  }
  return { type: 'formd_preview', data: { items } };
}

async function resolvePreviewFiling(id, ctx) {
  if (id !== 'latest' && !isAccession(id)) {
    throw invalidRef('formd_preview_filing 需要 latest 或合法 accession');
  }
  const payload = await callUpstream(ctx, SRC.preview, { limit: 5 });
  const rows = extractRows(payload);
  const row = id === 'latest'
    ? findLatestFiling(rows)
    : rows.find((item) => accessionOf(item) === id);
  if (!row) throw coded('OBJECT_NOT_FOUND', '预览窗口中没有该 Form D 记录');
  const accession = accessionOf(row);
  return {
    type: 'formd_preview_filing',
    data: row,
    links: {
      detail: {
        ref: `${ADAPTER}@formd_filing=${accession}`,
        text: '付费查看完整 Form D 解析',
      },
    },
  };
}

async function resolveFormd(id, ctx) {
  if (id !== 'latest' && !isAccession(id)) {
    throw invalidRef('formd_filing 需要 latest 或合法 accession');
  }
  const accession = id === 'latest' ? await latestAccession(ctx) : id;
  const payload = await callUpstream(
    ctx,
    SRC.getFormd,
    { accessionNumber: accession },
    { auth: true },
  );
  return { type: 'formd_filing', data: toObjectData(payload, 'filing') };
}

async function resolveCompany(id, ctx) {
  if (id !== 'latest' && !/^\d{1,10}$/.test(id)) {
    throw invalidRef('company 需要 latest 或 1-10 位 CIK');
  }
  const cik = id === 'latest' ? await latestCik(ctx) : id;
  const payload = await callUpstream(ctx, SRC.companyHistory, { cik }, { auth: true });
  return { type: 'company', data: toObjectData(payload, 'history') };
}

async function resolveCryptoLatest(id, ctx) {
  const match = /^(?:all|asset:([A-Za-z0-9._-]{1,20}))$/.exec(id);
  if (!match) throw invalidRef('crypto_etf_latest 需要 all 或 asset:代码');
  const asset = match[1] ? match[1].toUpperCase() : null;
  const args = asset ? { asset, limit: 20 } : { limit: 20 };
  const payload = await callUpstream(ctx, SRC.cryptoEtf, args, { auth: true });
  return { type: 'crypto_etf_latest', data: toObjectData(payload, 'filings') };
}

async function resolveCryptoDeltaSample(id, ctx) {
  if (id !== 'current') throw invalidRef('crypto_delta_sample 仅支持 current');
  const payload = await callUpstream(ctx, SRC.cryptoSample, {});
  return { type: 'crypto_delta_sample', data: toObjectData(payload, 'sample') };
}

const HANDLERS = {
  formd_preview: resolvePreview,
  formd_preview_filing: resolvePreviewFiling,
  formd_filing: resolveFormd,
  company: resolveCompany,
  crypto_delta_sample: resolveCryptoDeltaSample,
  crypto_etf_latest: resolveCryptoLatest,
};

export async function resolve(address, _options, ctx) {
  const { type, id } = parseAddress(address);
  if (!Object.hasOwn(HANDLERS, type)) throw invalidRef(`未知对象类型：${type}`);
  return HANDLERS[type](id, ctx);
}

function normalizeLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 1) return 5;
  return Math.min(20, Math.floor(number));
}

function tokensOf(query) {
  return oneLine(query, 200).toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
}

function matchesTokens(row, tokens) {
  const haystack = safeJson(row).toLowerCase();
  return tokens.every((token) => haystack.includes(token));
}

function collectRows(rows, refOf, limit, tokens, out) {
  for (const row of rows) {
    if (out.length >= limit) break;
    if (tokens && !matchesTokens(row, tokens)) continue;
    const ref = refOf(row);
    if (!ref) continue;
    out.push({ ref, text: textOf(row) });
  }
}

function introduceRows(settled, refOf, limit, tokens, out) {
  if (settled.status !== 'fulfilled') return;
  collectRows(extractRows(settled.value), refOf, limit, tokens, out);
}

async function searchPaid(query, limit, ctx) {
  const payload = await callUpstream(
    ctx,
    SRC.searchFormd,
    { q: query, limit },
    { auth: true },
  );
  const results = [];
  collectRows(extractRows(payload), paidRef, limit, null, results);
  return results;
}

async function searchFree(query, limit, ctx) {
  const tokens = tokensOf(query);
  const settled = await Promise.allSettled([
    callUpstream(ctx, SRC.preview, { limit: 5 }),
    callUpstream(ctx, SRC.cryptoSample, {}),
  ]);
  const results = [];
  introduceRows(settled[0], previewRef, limit, tokens, results);
  introduceRows(settled[1], sampleRef, limit, tokens, results);
  if (results.length === 0 && settled.every((item) => item.status === 'rejected')) {
    throw settled[0].reason;
  }
  return results;
}

function resultKey(result) {
  const match = /@formd_(?:preview_)?filing=([^?]+)$/.exec(result.ref);
  return match ? `formd:${match[1]}` : `${result.ref}|${result.text}`;
}

function dedupeResults(results, limit) {
  const seen = new Set();
  const out = [];
  for (const result of results) {
    if (out.length >= limit) break;
    const key = resultKey(result);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(result);
  }
  return out;
}

function settledValues(settled) {
  return settled.status === 'fulfilled' ? settled.value : [];
}

function searchFailure(started, error) {
  const message = oneLine(error?.message || error || '搜索失败', 300);
  return {
    ok: false,
    latencyMs: Math.max(0, Date.now() - started),
    error: { kind: 'api', message },
  };
}

function searchSuccess(started, results) {
  return {
    ok: true,
    latencyMs: Math.max(0, Date.now() - started),
    results,
  };
}

export const engine = {
  id: `gateway.search:${ADAPTER}`,
  group: 'gateway.search',
  name: 'sec-form-d-crypto-etf',
  displayName: 'SEC Form D 与 Crypto-ETF 情报',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Delaware AI Form D', 'BTC ETF', 'digital asset treasury'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const normalized = oneLine(query, 200);
      if (!normalized) return searchFailure(started, '查询不能为空');
      const limit = normalizeLimit(options?.recallLimit);
      const [paid, free] = await Promise.allSettled([
        searchPaid(normalized, limit, ctx),
        searchFree(normalized, limit, ctx),
      ]);
      const merged = [...settledValues(paid), ...settledValues(free)];
      const results = dedupeResults(merged, limit);
      if (results.length) return searchSuccess(started, results);
      if (paid.status === 'rejected') return searchFailure(started, paid.reason);
      if (free.status === 'rejected') return searchFailure(started, free.reason);
      return searchSuccess(started, results);
    },
  },
};
