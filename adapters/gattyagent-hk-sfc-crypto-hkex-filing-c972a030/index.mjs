const ADAPTER_ID = 'gattyagent-hk-sfc-crypto-hkex-filing-c972a030';
const SEARCH_NAME = ADAPTER_ID;
const TOOL_SFC = 'gatty_sfc_crypto_compliance';
const TOOL_HKEX = 'gatty_hkex_filings';
const TOOL_PDF = 'gatty_ocr_pdf';

const CRYPTO_LISTS = Object.freeze({
  licensed: 'licensed',
  applicants: 'applicants',
  closing_down: 'closing_down',
  removed: 'removed_applicants',
  suspicious: 'suspicious_platforms'
});

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function oneLine(value, max = 300) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function firstText(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function errorMessage(error) {
  return oneLine(error && error.message ? error.message : error, 300) || '未知错误';
}

function decodePart(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw fail('OBJECT_INVALID_REF', '地址中包含无效的 URL 编码');
  }
}

function contentText(result) {
  const content = Array.isArray(result && result.content) ? result.content : [];
  return content
    .map(part => (part && typeof part.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join('\n')
    .trim();
}

function translateUpstreamError(message) {
  const text = oneLine(message, 500) || '上游 MCP 工具调用失败';
  const low = text.toLowerCase();
  if (/(evm_private_key|x402|payment|http\s*40[12]|unauthori[sz]ed|forbidden)/.test(low)) {
    return fail('OBJECT_AUTH_REQUIRED', `上游需要可用的 x402 付款凭据: ${text}`);
  }
  if (/(not found|no active hkex|no .*matched|not in active)/.test(low)) {
    return fail('OBJECT_NOT_FOUND', `上游未找到目标: ${text}`);
  }
  return new Error(`上游 MCP 工具调用失败: ${text}`);
}

function parsePayload(result) {
  const text = contentText(result);
  if (result && result.isError) throw translateUpstreamError(text);
  if (result && result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  if (!text) throw new Error('上游 MCP 工具未返回内容');
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object') return parsed;
  } catch {
    throw new Error(`上游返回不是有效 JSON: ${oneLine(text, 160)}`);
  }
  throw new Error('上游返回不是 JSON 对象');
}

async function callTool(ctx, tool, args) {
  const result = await ctx.mcp.call(tool, args);
  return parsePayload(result);
}

function parseIntParam(params, name, min, max, fallback) {
  const raw = params.get(name);
  if (raw === null || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw fail('OBJECT_INVALID_REF', `${name} 必须为 ${min}-${max} 的整数`);
  }
  return value;
}

function cryptoRecordKey(category, row) {
  if (category === 'licensed') {
    return firstText(row.platform_name, row.ce_reference, row.operator_en);
  }
  if (category === 'suspicious') {
    return firstText(row.name, row.platform_name, row.operator_en);
  }
  return firstText(row.platform_name, row.operator_en, row.name);
}

function selectCryptoRecord(rows, key, category) {
  const normalized = key.trim().toLowerCase();
  const exact = rows.find(row => cryptoRecordKey(category, row).toLowerCase() === normalized);
  if (exact) return exact;
  if (rows.length === 1) return rows[0];
  return null;
}

async function resolveCrypto(body, ctx) {
  const slash = body.indexOf('/');
  if (slash <= 0 || slash === body.length - 1) {
    throw fail('OBJECT_INVALID_REF', 'crypto 地址应为 crypto=<category>/<key>');
  }
  const category = decodePart(body.slice(0, slash)).trim();
  const key = decodePart(body.slice(slash + 1)).trim();
  if (!Object.hasOwn(CRYPTO_LISTS, category) || !key) {
    throw fail('OBJECT_INVALID_REF', 'crypto 地址需要合法的 category 与 key');
  }

  const result = await callTool(ctx, TOOL_SFC, { query: key, category });
  const matches = result && result.matches ? result.matches : {};
  const list = matches[CRYPTO_LISTS[category]];
  const rows = Array.isArray(list) ? list : [];
  const record = selectCryptoRecord(rows, key, category);
  if (!record) {
    throw fail('OBJECT_NOT_FOUND', `SFC VATP ${category} 列表中没有与 ${oneLine(key, 80)} 唯一匹配的记录`);
  }

  return {
    type: 'crypto',
    data: {
      ...record,
      category,
      jurisdiction: firstText(result.jurisdiction, 'Hong Kong (SFC)')
    }
  };
}

async function resolveFiling(body, ctx) {
  const queryAt = body.indexOf('?');
  const stockRaw = queryAt >= 0 ? body.slice(0, queryAt) : body;
  const stock = decodePart(stockRaw).trim();
  if (!stock) throw fail('OBJECT_INVALID_REF', 'filing 地址需要股票代码或公司名');

  const params = new URLSearchParams(queryAt >= 0 ? body.slice(queryAt + 1) : '');
  const days = parseIntParam(params, 'days', 1, 365, 90);
  const limit = parseIntParam(params, 'limit', 1, 50, 15);
  const lang = (params.get('lang') || 'en').trim().toLowerCase();
  if (lang !== 'en' && lang !== 'zh') {
    throw fail('OBJECT_INVALID_REF', 'lang 只能为 en 或 zh');
  }
  const keyword = (params.get('keyword') || '').trim();

  const data = await callTool(ctx, TOOL_HKEX, { stock, days, limit, keyword, lang });
  if (!data || !Array.isArray(data.filings)) {
    throw new Error('HKEX 返回缺少 filings 数组');
  }
  return { type: 'filing', data };
}

async function resolvePdf(body, ctx) {
  const queryAt = body.indexOf('?');
  const urlRaw = queryAt >= 0 ? body.slice(0, queryAt) : body;
  const url = decodePart(urlRaw).trim();
  if (!/^https?:\/\//i.test(url)) {
    throw fail('OBJECT_INVALID_REF', 'pdf 地址需要 URL 编码后的 http(s) PDF URL');
  }

  const params = new URLSearchParams(queryAt >= 0 ? body.slice(queryAt + 1) : '');
  const pages = parseIntParam(params, 'pages', 1, 15, 8);
  const visionText = (params.get('vision') || '0').trim().toLowerCase();
  if (!['0', '1', 'true', 'false'].includes(visionText)) {
    throw fail('OBJECT_INVALID_REF', 'vision 只能为 0、1、true 或 false');
  }
  const vision = visionText === '1' || visionText === 'true';

  const data = await callTool(ctx, TOOL_PDF, {
    url,
    max_pages: pages,
    force_vision: vision
  });
  if (!data || typeof data.markdown !== 'string') {
    throw new Error('PDF OCR 返回缺少 markdown 字段');
  }
  return { type: 'pdf', data };
}

export async function resolve(address, { signal, version }, ctx) {
  if (typeof address !== 'string') {
    throw fail('OBJECT_INVALID_REF', '对象地址必须为字符串');
  }
  if (address.startsWith('crypto=')) return resolveCrypto(address.slice(7), ctx);
  if (address.startsWith('filing=')) return resolveFiling(address.slice(7), ctx);
  if (address.startsWith('pdf=')) return resolvePdf(address.slice(4), ctx);
  throw fail('OBJECT_INVALID_REF', `未知对象地址: ${oneLine(address, 120)}`);
}

function cryptoCandidateText(category, row) {
  const key = cryptoRecordKey(category, row);
  const operator = firstText(row.operator_en, row.name);
  const date = firstText(
    row.licence_date,
    row.application_date,
    row.added_date,
    row.close_down_deadline,
    row.removal_date
  );
  const parts = [`SFC VATP ${category}`, key];
  if (operator && operator !== key) parts.push(operator);
  if (date) parts.push(date);
  return oneLine(parts.join(' | '), 240);
}

function appendCryptoResults(matches, target) {
  for (const [category, listName] of Object.entries(CRYPTO_LISTS)) {
    const rows = Array.isArray(matches[listName]) ? matches[listName] : [];
    for (const row of rows) {
      const key = cryptoRecordKey(category, row);
      if (!key) continue;
      target.push({
        ref: `${ADAPTER_ID}@crypto=${category}/${encodeURIComponent(key)}`,
        text: cryptoCandidateText(category, row)
      });
    }
  }
}

async function searchSfc(query, max, ctx) {
  const data = await callTool(ctx, TOOL_SFC, { query, category: 'all' });
  const matches = data && data.matches && typeof data.matches === 'object' ? data.matches : {};
  const results = [];
  appendCryptoResults(matches, results);
  return results.slice(0, max);
}

async function searchHkex(query, ctx) {
  try {
    const data = await callTool(ctx, TOOL_HKEX, {
      stock: query,
      days: 90,
      limit: 15,
      keyword: '',
      lang: 'en'
    });
    const code = firstText(String(data.stock_code || ''), String(data.ticker_hk || '').replace(/\.HK$/i, ''));
    if (!code) return [];
    const name = firstText(data.stock_name, data.ticker_hk, code);
    const total = data.total_matched ?? data.count ?? 0;
    return [
      {
        ref: `${ADAPTER_ID}@filing=${encodeURIComponent(code)}?days=90&limit=15&lang=en`,
        text: oneLine(`HKEX 披露 | ${name} (${firstText(data.ticker_hk, code)}) | ${data.count ?? 0}/${total} 条公告（近 90 天）`, 240)
      }
    ];
  } catch (error) {
    if (error && (error.code === 'OBJECT_NOT_FOUND' || error.code === 'OBJECT_INVALID_REF')) return [];
    throw error;
  }
}

async function collectCandidates(query, max, ctx) {
  const cryptoResults = await searchSfc(query, max, ctx);
  if (cryptoResults.length > 0) return cryptoResults;
  return searchHkex(query, ctx);
}

function recallLimitOf(options) {
  const value = Number(options && options.recallLimit);
  if (Number.isInteger(value) && value > 0) return Math.min(value, 50);
  return 20;
}

export const engine = {
  id: `gateway.search:${SEARCH_NAME}`,
  group: 'gateway.search',
  name: SEARCH_NAME,
  displayName: 'GattyAgent 香港 SFC 与 HKEX 公告检索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['OSL', 'HashKey', '0700']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const cleanQuery = oneLine(query, 300);
      if (cleanQuery.length < 2) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: '查询词至少需要 2 个字符' }
        };
      }
      try {
        const results = await collectCandidates(cleanQuery, recallLimitOf(options), ctx);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: errorMessage(error) }
        };
      }
    }
  }
};
