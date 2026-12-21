const ADAPTER_ID = 'publicrows-web-3275c17a';

const SOURCE = {
  web: 'publicrows_web_search',
  pdf: 'publicrows_document_to_data',
  contact: 'publicrows_website_contacts',
  maps: 'publicrows_google_maps_leads',
};

const ROW_KEYS = [
  'results', 'items', 'organicResults', 'webPages', 'data', 'documents',
  'pages', 'records', 'businesses', 'places', 'leads', 'rows',
];
const PDF_KEYS = ['text', 'markdown', 'content', 'pages', 'fields', 'tables', 'data'];
const CONTACT_KEYS = ['emails', 'phones', 'socialProfiles', 'socials', 'social', 'email', 'phone', 'contacts', 'data'];
const MAP_KEYS = ['name', 'title', 'address', 'fullAddress', 'formattedAddress', 'phone', 'website', 'placeId', 'place_id', 'rating'];

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function invalid(message) {
  return fail('OBJECT_INVALID_REF', message);
}

function encode(value) {
  return encodeURIComponent(String(value));
}

function decode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw invalid('地址中的 URL 编码无效');
  }
}

function errorMessage(response) {
  const blocks = Array.isArray(response.content) ? response.content : [];
  const text = blocks
    .map((block) => (block && typeof block.text === 'string' ? block.text : ''))
    .filter(Boolean)
    .join(' ')
    .trim();
  return (text || '上游工具调用失败').slice(0, 800);
}

function parsePayload(response) {
  if (response.structuredContent !== undefined && response.structuredContent !== null) {
    return response.structuredContent;
  }
  const blocks = Array.isArray(response.content) ? response.content : [];
  const text = blocks
    .map((block) => (block && typeof block.text === 'string' ? block.text : ''))
    .filter(Boolean)
    .join('\n')
    .trim();
  if (!text) throw fail('OBJECT_NOT_FOUND', '上游响应为空');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function call(source, args, ctx) {
  let response;
  try {
    response = await ctx.mcp.call(source, args);
  } catch (error) {
    throw fail('OBJECT_UPSTREAM_ERROR', `上游调用异常：${(error && error.message) || error}`);
  }
  if (!response || response.isError) {
    const message = response ? errorMessage(response) : '上游工具无响应';
    const code = /auth|token|unauthor|forbidden|401|403/i.test(message)
      ? 'OBJECT_AUTH_REQUIRED'
      : 'OBJECT_UPSTREAM_ERROR';
    throw fail(code, message);
  }
  return parsePayload(response);
}

function isInputError(error) {
  if (!error || error.code === 'OBJECT_AUTH_REQUIRED') return false;
  const message = String(error.message || '');
  if (/auth|token|unauthor|forbidden|401|403|payment|credit|billing|quota/i.test(message)) return false;
  const looksLikeValidation = /(invalid|missing|required|unknown|unexpected|unsupported|validation|must be)/i.test(message);
  const namesInput = /(input|argument|param|field|property|query|queries|url|urls|website|websites|schema)/i.test(message);
  return looksLikeValidation && namesInput;
}

async function callFlexible(source, variants, ctx) {
  let lastError;
  for (const args of variants) {
    try {
      return await call(source, args, ctx);
    } catch (error) {
      lastError = error;
      if (!isInputError(error)) throw error;
    }
  }
  throw lastError;
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function hasValue(value) {
  if (value === null || value === undefined) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  if (Array.isArray(value)) return value.some(hasValue);
  if (typeof value === 'object') return Object.values(value).some(hasValue);
  return true;
}

function hasAny(record, keys) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return false;
  return keys.some((key) => hasValue(record[key]));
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

function unwrap(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return payload;
  const nested = payload.data;
  return nested && typeof nested === 'object' && !Array.isArray(nested) ? nested : payload;
}

function recordsOf(payload) {
  const rows = rowsOf(payload);
  if (rows.length) return rows;
  const single = unwrap(payload);
  return single && typeof single === 'object' && !Array.isArray(single) ? [single] : [];
}

function extractUrl(record) {
  if (!record || typeof record !== 'object') return '';
  return firstString(
    record.url,
    record.websiteUrl,
    record.website,
    record.site,
    record.domain,
    record.documentUrl,
    record.sourceUrl,
    record.link,
    record.href,
  );
}

function canonicalUrl(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  try {
    const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text);
    const parsed = new URL(hasScheme ? text : `https://${text}`);
    parsed.hash = '';
    parsed.hostname = parsed.hostname.toLowerCase();
    parsed.pathname = parsed.pathname.replace(/\/+$/, '') || '/';
    return parsed.toString().replace(/\/$/, '');
  } catch {
    return text.replace(/\/+$/, '').toLowerCase();
  }
}

function sameUrl(left, right) {
  const a = canonicalUrl(left);
  const b = canonicalUrl(right);
  return Boolean(a && a === b);
}

function findRecord(payload, wantedUrl) {
  const records = recordsOf(payload);
  if (!records.length) return null;
  const matched = records.find(
    (record) => record && typeof record === 'object' && wantedUrl && sameUrl(extractUrl(record), wantedUrl),
  );
  return matched || (records.length === 1 ? records[0] : null);
}

function searchRow(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
  const url = firstString(row.url, row.link, row.href);
  if (!url) return null;
  return {
    raw: row,
    url,
    title: firstString(row.title, row.name) || url,
    snippet: firstString(row.snippet, row.description, row.text, row.content) || '',
  };
}

function oneLine(...parts) {
  return parts
    .filter((part) => typeof part === 'string' && part.trim())
    .map((part) => part.replace(/\s+/g, ' ').trim())
    .join(' — ');
}

function mapKeys(row) {
  if (!row || typeof row !== 'object') return [];
  const id = firstString(row.placeId, row.place_id, row.id, row.cid);
  const name = firstString(row.name, row.title);
  const address = firstString(row.address, row.fullAddress, row.formattedAddress);
  const pair = [name, address].filter(Boolean).join('|');
  const reverse = [address, name].filter(Boolean).join('|');
  return [id, pair, reverse, name, address].filter(Boolean);
}

function webArgs(query) {
  return [{ query }, { queries: [query] }];
}

function pdfArgs(url, fields) {
  const extra = fields.length ? { fields } : {};
  return [
    { url, ...extra },
    { documentUrl: url, ...extra },
    { documentUrls: [url], ...extra },
    { urls: [url], ...extra },
  ];
}

function contactArgs(url) {
  return [
    { websites: [url] },
    { urls: [url] },
    { websiteUrls: [url] },
    { url },
  ];
}

function mapArgs(query) {
  return [{ queries: [query] }, { searchQueries: [query] }, { query }];
}

async function resolveSearchResult(rest, ctx) {
  const match = /^q=([^&]+)&u=([^&]+)$/.exec(rest);
  if (!match) throw invalid('search-result 地址格式应为 q=<查询>&u=<结果URL>');
  const query = decode(match[1]).trim();
  const wantedUrl = decode(match[2]).trim();
  if (!query || !wantedUrl) throw invalid('search-result 地址缺少查询词或结果 URL');
  const payload = await callFlexible(SOURCE.web, webArgs(query), ctx);
  const hit = recordsOf(payload)
    .map(searchRow)
    .filter(Boolean)
    .find((row) => sameUrl(row.url, wantedUrl));
  if (!hit) throw fail('OBJECT_NOT_FOUND', '该查询的搜索结果中未找到目标 URL');
  return { type: 'search-result', data: hit.raw };
}

async function resolvePdf(rest, ctx) {
  const match = /^u=([^&]+)(?:&f=([^&]+))?$/.exec(rest);
  if (!match) throw invalid('pdf 地址格式应为 u=<文档URL>&f=<字段1|字段2>');
  const url = decode(match[1]).trim();
  const fields = match[2]
    ? decode(match[2]).split('|').map((field) => field.trim()).filter(Boolean)
    : [];
  if (!url) throw invalid('pdf 地址缺少文档 URL');
  const payload = await callFlexible(SOURCE.pdf, pdfArgs(url, fields), ctx);
  const record = unwrap(findRecord(payload, url));
  if (!hasAny(record, PDF_KEYS)) throw fail('OBJECT_NOT_FOUND', '未读取到该文档的提取内容');
  return { type: 'pdf', data: record };
}

async function resolveContact(rest, ctx) {
  const match = /^u=([^&]+)$/.exec(rest);
  if (!match) throw invalid('contact 地址格式应为 u=<网站URL>');
  const url = decode(match[1]).trim();
  if (!url) throw invalid('contact 地址缺少网站 URL');
  const payload = await callFlexible(SOURCE.contact, contactArgs(url), ctx);
  const record = unwrap(findRecord(payload, url));
  if (!hasAny(record, CONTACT_KEYS)) throw fail('OBJECT_NOT_FOUND', '未读取到该网站的联系方式');
  return { type: 'contact', data: record };
}

async function resolveMap(rest, ctx) {
  const match = /^q=([^&]+)&k=([^&]+)$/.exec(rest);
  if (!match) throw invalid('map 地址格式应为 q=<查询>&k=<地点ID或名称|地址>');
  const query = decode(match[1]).trim();
  const key = decode(match[2]).trim();
  if (!query || !key) throw invalid('map 地址缺少查询词或商家定位键');
  const payload = await callFlexible(SOURCE.maps, mapArgs(query), ctx);
  const hit = recordsOf(payload).find((record) => mapKeys(record).includes(key));
  if (!hit || !hasAny(hit, MAP_KEYS)) throw fail('OBJECT_NOT_FOUND', '该查询的商家结果中未找到目标商家');
  return { type: 'map', data: hit };
}

export async function resolve(address, { signal, version }, ctx) {
  const match = /^([a-z-]+)=(.+)$/.exec(String(address || ''));
  if (!match) throw invalid('无法识别的对象地址');
  const handlers = {
    'search-result': resolveSearchResult,
    pdf: resolvePdf,
    contact: resolveContact,
    map: resolveMap,
  };
  const handler = handlers[match[1]];
  if (!handler) throw invalid(`不支持的对象类型：${match[1]}`);
  return handler(match[2], ctx);
}

export const engine = {
  id: 'gateway.search:publicrows-web-3275c17a',
  group: 'gateway.search',
  name: 'publicrows-web-3275c17a',
  displayName: 'PublicRows 网页搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Apify MCP server documentation'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const text = String(query || '').trim();
        if (!text) {
          return { ok: false, latencyMs: Date.now() - started, error: { kind: 'input', message: '查询不能为空' } };
        }
        const limit = Math.max(1, Math.min(Number(options && options.recallLimit) || 10, 50));
        const payload = await callFlexible(SOURCE.web, webArgs(text), ctx);
        const results = recordsOf(payload)
          .map(searchRow)
          .filter(Boolean)
          .slice(0, limit)
          .map((row) => ({
            ref: `${ADAPTER_ID}@search-result=q=${encode(text)}&u=${encode(row.url)}`,
            text: oneLine(row.title, row.snippet),
          }));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: String((error && error.message) || '搜索失败') },
        };
      }
    },
  },
};
