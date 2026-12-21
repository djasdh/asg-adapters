const ADAPTER_ID = 'jobs-events-companies-google-sheets-40bab7bd';
const SOURCES = {
  papers: 'xspace_academic_papers',
  companies: 'xspace_company_registry',
};
const RESULT_KEYS = ['items', 'results', 'data', 'records', 'papers', 'companies', 'output', 'datasetItems'];
const PAPER_DOI_KEYS = ['doi', 'DOI', 'paperDoi', 'doiUrl', 'url', 'landingPageUrl', 'link', 'paperUrl', 'sourceUrl'];
const PAPER_TITLE_KEYS = ['title', 'name', 'displayName', 'paperTitle'];
const PAPER_YEAR_KEYS = ['year', 'publicationYear', 'publishedYear', 'publication_date', 'published'];
const PAPER_VENUE_KEYS = ['venue', 'journal', 'source', 'publisher', 'containerTitle'];
const COMPANY_LEI_KEYS = ['lei', 'LEI', 'leiCode'];
const COMPANY_NUM_KEYS = ['registryNumber', 'companyNumber', 'registrationNumber', 'company_number', 'number', 'registrationNo'];
const COMPANY_NAME_KEYS = ['name', 'companyName', 'legalName', 'displayName', 'title'];
const COMPANY_EXTRA_KEYS = ['jurisdiction', 'country', 'countryCode', 'status', 'registry', 'registryName'];

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error ?? '未知错误');
}

function textOf(result) {
  if (!result?.content) return '';
  return result.content
    .filter(item => item?.type === 'text' && typeof item.text === 'string')
    .map(item => item.text)
    .join('\n')
    .trim();
}

function parseText(text) {
  if (!text) throw fail('上游未返回内容', 'UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {}
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (lines.length) {
    try {
      const rows = lines.map(line => JSON.parse(line));
      if (rows.every(isObject)) return rows;
    } catch {}
  }
  throw fail('上游返回无法解析为 JSON', 'UPSTREAM_ERROR');
}

function payload(result) {
  if (result?.isError) {
    const detail = textOf(result) || '未知错误';
    const authProblem = /(401|403|unauthori[sz]ed|forbidden|auth|token|credential)/i.test(detail);
    throw fail(`上游读取失败：${detail.slice(0, 300)}`, authProblem ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR');
  }
  if (result?.structuredContent !== undefined) return result.structuredContent;
  return parseText(textOf(result));
}

function recordsOf(value) {
  if (Array.isArray(value)) return value.filter(isObject);
  if (!isObject(value)) return [];
  for (const key of RESULT_KEYS) {
    const child = value[key];
    if (Array.isArray(child)) return child.filter(isObject);
    if (isObject(child)) {
      const nested = recordsOf(child);
      if (nested.length) return nested;
    }
  }
  return [];
}

function stringValues(obj, keys) {
  const out = [];
  for (const key of keys) {
    const value = obj?.[key];
    if (typeof value === 'string' && value.trim()) out.push(value.trim());
  }
  return out;
}

function firstString(obj, keys) {
  for (const key of keys) {
    const value = obj?.[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return '';
}

function normToken(value) {
  return value === undefined || value === null ? '' : String(value).replace(/\s+/g, '').toLowerCase();
}

function doiOf(value) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  const match = /10\.\d{4,9}\/[-._;()/:A-Z0-9]+/i.exec(text);
  return match ? match[0].replace(/[.,;]+$/, '') : '';
}

function doiFromRecord(record) {
  for (const value of stringValues(record, PAPER_DOI_KEYS)) {
    const doi = doiOf(value);
    if (doi) return doi;
  }
  return '';
}

function paperText(record) {
  const title = firstString(record, PAPER_TITLE_KEYS) || '未命名论文';
  const doi = doiFromRecord(record);
  const year = firstString(record, PAPER_YEAR_KEYS);
  const venue = firstString(record, PAPER_VENUE_KEYS);
  return oneLine([title, doi && `DOI ${doi}`, year, venue].filter(Boolean).join(' · '));
}

function companyKey(record) {
  const lei = firstString(record, COMPANY_LEI_KEYS).replace(/\s+/g, '');
  if (lei) return `lei:${lei}`;
  const number = firstString(record, COMPANY_NUM_KEYS).replace(/\s+/g, '');
  if (number) return `reg:${number}`;
  return '';
}

function companyText(record) {
  const name = firstString(record, COMPANY_NAME_KEYS) || '未命名公司';
  const ids = [];
  const lei = firstString(record, COMPANY_LEI_KEYS);
  const number = firstString(record, COMPANY_NUM_KEYS);
  if (lei) ids.push(`LEI ${lei}`);
  if (number) ids.push(`注册号 ${number}`);
  const extra = stringValues(record, COMPANY_EXTRA_KEYS).slice(0, 2);
  return oneLine([name, ...ids, ...extra].join(' · '));
}

function parseCompanyKey(input) {
  const value = input.trim();
  const match = /^(lei|reg):(.+)$/i.exec(value);
  if (match && match[2].trim()) return { kind: match[1].toLowerCase(), value: match[2].trim() };
  if (/^[A-Z0-9]{20}$/i.test(value)) return { kind: 'lei', value };
  return null;
}

function matchesCompany(record, parsed) {
  if (parsed.kind === 'lei') {
    return normToken(firstString(record, COMPANY_LEI_KEYS)) === normToken(parsed.value);
  }
  return COMPANY_NUM_KEYS.some(key => normToken(record?.[key]) === normToken(parsed.value));
}

async function callRecords(source, query, ctx) {
  const result = await ctx.mcp.call(source, { query });
  return recordsOf(payload(result));
}

async function resolvePaper(key, ctx) {
  const doi = doiOf(key);
  if (!doi) throw fail('论文地址应为 DOI', 'OBJECT_INVALID_REF');
  const records = await callRecords(SOURCES.papers, doi, ctx);
  const target = doi.toLowerCase();
  const hit = records.find(record => doiFromRecord(record).toLowerCase() === target);
  if (!hit) throw fail('未找到该 DOI 对应的论文', 'OBJECT_NOT_FOUND');
  return { type: 'paper', data: hit };
}

async function resolveCompany(key, ctx) {
  const parsed = parseCompanyKey(key);
  if (!parsed) throw fail('公司地址应为 lei:<LEI> 或 reg:<注册号>', 'OBJECT_INVALID_REF');
  const records = await callRecords(SOURCES.companies, parsed.value, ctx);
  const hit = records.find(record => matchesCompany(record, parsed));
  if (!hit) throw fail('未找到该公司', 'OBJECT_NOT_FOUND');
  return { type: 'company', data: hit };
}

export async function resolve(address, _context, ctx) {
  if (typeof address !== 'string') throw fail('地址必须是字符串', 'OBJECT_INVALID_REF');
  const match = /^(paper|company)=(.+)$/.exec(address);
  if (!match) throw fail('未知地址，应为 paper=... 或 company=...', 'OBJECT_INVALID_REF');
  let key;
  try {
    key = decodeURIComponent(match[2]).trim();
  } catch {
    throw fail('地址编码无效', 'OBJECT_INVALID_REF');
  }
  if (!key) throw fail('地址缺少对象标识', 'OBJECT_INVALID_REF');
  if (match[1] === 'paper') return resolvePaper(key, ctx);
  return resolveCompany(key, ctx);
}

function refsFor(type, records, keyOf, labelOf) {
  const seen = new Set();
  const out = [];
  for (const record of records) {
    const key = keyOf(record);
    if (!key) continue;
    const dedupe = String(key).toLowerCase();
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    out.push({
      ref: `${ADAPTER_ID}@${type}=${encodeURIComponent(key)}`,
      text: labelOf(record),
    });
  }
  return out;
}

async function searchOne(source, type, query, keyOf, labelOf, ctx) {
  const records = await callRecords(source, query, ctx);
  return refsFor(type, records, keyOf, labelOf);
}

async function attempt(run) {
  try {
    return { rows: await run(), error: '' };
  } catch (error) {
    return { rows: [], error: messageOf(error) };
  }
}

function failureMessage(groups, errors) {
  if (!errors.length || !groups.every(group => group.length === 0)) return '';
  return errors.join('；').slice(0, 500);
}

function positiveInt(value) {
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 10;
}

function interleave(groups, limit) {
  const out = [];
  for (let index = 0; out.length < limit; index += 1) {
    let added = false;
    for (const group of groups) {
      if (group[index]) {
        out.push(group[index]);
        added = true;
        if (out.length >= limit) break;
      }
    }
    if (!added) break;
  }
  return out;
}

async function search(query, options, ctx) {
  const started = Date.now();
  const text = typeof query === 'string' ? query.trim() : '';
  if (!text) return { ok: false, latencyMs: 0, error: { kind: 'api', message: 'query 不能为空' } };
  if (options?.signal?.aborted) return { ok: false, latencyMs: 0, error: { kind: 'api', message: '搜索已取消' } };
  const outcomes = await Promise.all([
    attempt(() => searchOne(SOURCES.papers, 'paper', text, doiFromRecord, paperText, ctx)),
    attempt(() => searchOne(SOURCES.companies, 'company', text, companyKey, companyText, ctx)),
  ]);
  const groups = [];
  const errors = [];
  for (const outcome of outcomes) {
    groups.push(outcome.rows);
    if (outcome.error) errors.push(outcome.error);
  }
  const message = failureMessage(groups, errors);
  if (message) {
    return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message } };
  }
  return {
    ok: true,
    latencyMs: Date.now() - started,
    results: interleave(groups, positiveInt(options?.recallLimit)),
  };
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: 'extractly-space',
  displayName: 'Extractly Space 论文与注册公司',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['microplastics and human health systematic reviews', 'Equinor LEI'],
    },
  ],
  runtime: { kind: 'search', search },
};
