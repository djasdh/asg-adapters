const ADAPTER = 'startup-funding-tracker-8fd604ba';
const BINDINGS = {
  company: 'sft_get_company_profile',
  search: 'sft_search_funded_companies',
  daily: 'sft_get_daily_filings'
};
const ROW_KEYS = ['companies', 'results', 'items', 'filings', 'data'];
const SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

function makeError(code, message, cause) {
  const error = new Error(message);
  error.code = code;
  if (cause !== undefined) error.cause = cause;
  return error;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function firstText(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function oneLine(value) {
  return value.replace(/\s+/g, ' ').trim().slice(0, 500);
}

function resultMessage(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  const block = blocks.find((item) => typeof item?.text === 'string');
  return block ? block.text : '';
}

function upstreamError(message, cause) {
  const raw = message || '上游工具读取失败';
  const low = raw.toLowerCase();
  if (/unauthor|forbidden|api key|401|403/.test(low)) {
    return makeError('OBJECT_AUTH_REQUIRED', '需要有效的 Startup Funding Tracker API 凭据', cause);
  }
  if (/not found|no company|no person|404|does not exist/.test(low)) {
    return makeError('OBJECT_NOT_FOUND', '未找到对应记录', cause);
  }
  return makeError('OBJECT_UPSTREAM_ERROR', raw, cause);
}

function parseResult(result) {
  if (result?.structuredContent != null) return result.structuredContent;
  const text = resultMessage(result);
  if (!text) throw makeError('OBJECT_INVALID_RESPONSE', '上游未返回可解析数据');
  try {
    return JSON.parse(text);
  } catch (error) {
    throw makeError('OBJECT_INVALID_RESPONSE', '上游返回内容不是 JSON', error);
  }
}

async function callTool(binding, args, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(binding, args);
  } catch (error) {
    throw upstreamError(error?.message || String(error), error);
  }
  if (result?.isError) throw upstreamError(resultMessage(result) || '上游工具返回错误');
  return parseResult(result);
}

function extractRows(data) {
  if (Array.isArray(data)) return data;
  if (!isObject(data)) return [];
  for (const key of ROW_KEYS) {
    const value = data[key];
    if (Array.isArray(value)) return value;
    if (isObject(value)) {
      const nested = extractRows(value);
      if (nested.length) return nested;
    }
  }
  return [];
}

function companySlug(row) {
  const nested = isObject(row?.company) ? row.company : null;
  const raw = row?.company_slug ?? row?.companySlug ?? nested?.slug ?? row?.slug;
  if (typeof raw !== 'string') return '';
  const slug = raw.trim();
  return SLUG_RE.test(slug) ? slug : '';
}

function companyName(row) {
  const nested = isObject(row?.company) ? row.company : null;
  return firstText(
    nested?.name,
    row?.company_name,
    row?.companyName,
    typeof row?.company === 'string' ? row.company : '',
    row?.name
  );
}

function companyText(row) {
  const nested = isObject(row?.company) ? row.company : {};
  const parts = [
    firstText(nested.name, row?.company_name, row?.companyName, typeof row?.company === 'string' ? row.company : '', row?.name),
    firstText(nested.industry, row?.industry),
    firstText(nested.sub_industry, nested.subIndustry, row?.sub_industry, row?.subIndustry),
    firstText(nested.state, nested.state_code, nested.stateCode, row?.state, row?.state_code),
    firstText(nested.description, nested.summary, nested.tagline, row?.description, row?.summary)
  ].filter(Boolean);
  return parts.join(' · ');
}

function dailyItem(row) {
  if (!isObject(row)) return null;
  const slug = companySlug(row);
  if (!slug) return null;
  const name = companyName(row);
  const filing = firstText(row.form_type, row.formType, row.filing_type, row.type);
  const label = name && name !== slug ? `${name}（${slug}）` : slug;
  return {
    ref: `${ADAPTER}@company=${slug}`,
    text: oneLine(filing ? `${label} · ${filing}` : label)
  };
}

function dailyItems(rows) {
  const items = [];
  for (const row of rows) {
    const item = dailyItem(row);
    if (item) items.push(item);
  }
  return items;
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : null;
}

function shiftDate(date, delta) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + delta);
  return value.toISOString().slice(0, 10);
}

function dateLinks(date) {
  return {
    prev: {
      ref: `${ADAPTER}@daily_filings=${shiftDate(date, -1)}`,
      text: '前一日 Form D 申报'
    },
    next: {
      ref: `${ADAPTER}@daily_filings=${shiftDate(date, 1)}`,
      text: '后一日 Form D 申报'
    }
  };
}

async function resolveDaily(key, signal, ctx) {
  signal?.throwIfAborted?.();
  const date = key === 'latest' ? null : validDate(key);
  if (key !== 'latest' && !date) throw makeError('OBJECT_INVALID_REF', '日期对象地址无效');
  const data = await callTool(BINDINGS.daily, date ? { date } : {}, ctx);
  const items = dailyItems(extractRows(data));
  const returnedDate = isObject(data)
    ? validDate(firstText(data.date, data.as_of, data.asOf, data.filing_date))
    : null;
  const pageDate = date || returnedDate;
  if (!pageDate) return { type: 'collection', data: { items } };
  return { type: 'collection', data: { items }, links: dateLinks(pageDate) };
}

export async function resolve(address, { signal } = {}, ctx) {
  const company = /^company=([A-Za-z0-9][A-Za-z0-9_-]*)$/.exec(address);
  if (company) {
    signal?.throwIfAborted?.();
    const data = await callTool(BINDINGS.company, { slug: company[1] }, ctx);
    return { type: 'company', data };
  }
  const daily = /^daily_filings=(latest|\d{4}-\d{2}-\d{2})$/.exec(address);
  if (daily) return resolveDaily(daily[1], signal, ctx);
  throw makeError('OBJECT_INVALID_REF', '未知的 Startup Funding Tracker 对象地址');
}

function searchItem(row) {
  if (!isObject(row)) return null;
  const slug = companySlug(row);
  if (!slug) return null;
  return { slug, text: oneLine(companyText(row) || slug) };
}

function collectSearchResults(rows, limit) {
  const results = [];
  const seen = new Set();
  for (const row of rows) {
    const item = searchItem(row);
    if (!item || seen.has(item.slug)) continue;
    seen.add(item.slug);
    results.push({ ref: `${ADAPTER}@company=${item.slug}`, text: item.text });
    if (results.length >= limit) break;
  }
  return results;
}

function recallLimit(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.min(Math.floor(number), 50) : 10;
}

export const engine = {
  id: 'gateway.search:startup-funding-tracker-8fd604ba',
  group: 'gateway.search',
  name: 'startup_funding_tracker',
  displayName: 'Startup Funding Tracker 公司搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['artificial intelligence', 'biotechnology', 'climate technology']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const term = typeof query === 'string' ? query.trim() : '';
        if (!term) throw makeError('SEARCH_INVALID_QUERY', '查询词不能为空');
        options?.signal?.throwIfAborted?.();
        const data = await callTool(BINDINGS.search, { keyword: term }, ctx);
        const results = collectSearchResults(extractRows(data), recallLimit(options?.recallLimit));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || '搜索失败' }
        };
      }
    }
  }
};
