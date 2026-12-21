const ADAPTER_ID = 'beaconmfg-china-supplier-directory-b53534c5';
const SEARCH_TOOL = 'beaconmfg_search_vendors';
const VENDOR_TOOL = 'beaconmfg_get_vendor';

const ID_KEYS = [
  'id',
  'vendor_id',
  'vendorId',
  'uscc',
  'credit_code',
  'unified_social_credit_code',
  'company_id'
];
const NAME_KEYS = ['name', 'company_name', 'vendor_name', 'name_cn', 'name_en'];
const INDUSTRY_KEYS = ['industry', 'industry_name', 'industry_code', 'gbt_industry'];
const PROVINCE_KEYS = ['province', 'region'];
const CITY_KEYS = ['city'];
const SUMMARY_KEYS = ['description', 'summary', 'main_products', 'products'];

function fail(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function isRecord(value) {
  if (!value) return false;
  if (typeof value !== 'object') return false;
  return !Array.isArray(value);
}

function textValue(value) {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed || null;
  }
  if (typeof value === 'number') return String(value);
  return null;
}

function firstText(row, keys) {
  if (!isRecord(row)) return null;
  for (const key of keys) {
    const value = textValue(row[key]);
    if (value) return value;
  }
  return null;
}

function includesAny(text, needles) {
  for (const needle of needles) {
    if (text.includes(needle)) return true;
  }
  return false;
}

function contentText(content) {
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const part of content) {
    const text = textValue(part && part.text);
    if (text) parts.push(text);
  }
  return parts.join('\n').trim();
}

function toolError(result) {
  let message = '上游返回错误';
  const text = contentText(result && result.content);
  if (text) message = text;
  const lower = message.toLowerCase();
  if (includesAny(lower, ['not found', 'no such', '404']) || message.includes('不存在')) {
    return fail('上游未找到该供应商: ' + message, 'OBJECT_NOT_FOUND');
  }
  if (includesAny(lower, ['unauthorized', 'forbidden', '401', '403', 'auth'])) {
    return fail('上游要求授权或凭据: ' + message, 'OBJECT_AUTH_REQUIRED');
  }
  return fail('上游调用失败: ' + message, 'OBJECT_UPSTREAM_ERROR');
}

function readPayload(result) {
  if (!result) throw fail('上游无响应', 'OBJECT_UPSTREAM_ERROR');
  if (result.isError) throw toolError(result);
  if (isRecord(result.structuredContent)) return result.structuredContent;
  const raw = contentText(result.content);
  if (!raw) throw fail('上游未返回可解析数据', 'OBJECT_UPSTREAM_ERROR');
  try {
    return JSON.parse(raw);
  } catch {
    throw fail('上游返回了非 JSON 数据', 'OBJECT_UPSTREAM_ERROR');
  }
}

function extractItems(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload) return [];
  if (typeof payload !== 'object') return [];
  for (const key of ['vendors', 'items', 'results', 'records', 'list']) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  if (payload.data) return extractItems(payload.data);
  return [];
}

function unwrapVendor(payload) {
  if (Array.isArray(payload)) return payload[0] || null;
  if (!isRecord(payload)) return null;
  if (isRecord(payload.vendor)) return payload.vendor;
  if (isRecord(payload.data)) return unwrapVendor(payload.data);
  return payload;
}

function pickId(row) {
  const id = firstText(row, ID_KEYS);
  if (id) return id;
  if (typeof row.id === 'number') return String(row.id);
  return null;
}

function cleanLine(text) {
  return String(text).replace(/\s+/g, ' ').trim();
}

function toResult(row) {
  if (!isRecord(row)) return null;
  const id = pickId(row);
  if (!id) return null;
  const name = firstText(row, NAME_KEYS) || '供应商 ' + id;
  const area = [
    firstText(row, PROVINCE_KEYS),
    firstText(row, CITY_KEYS)
  ].filter(Boolean).join(' ');
  const details = [
    firstText(row, INDUSTRY_KEYS),
    area,
    firstText(row, SUMMARY_KEYS)
  ].filter(Boolean).join(' | ');
  const text = details ? name + ' | ' + details : name;
  return {
    ref: ADAPTER_ID + '@vendor=' + encodeURIComponent(id),
    text: cleanLine(text)
  };
}

function normalizeLimit(value) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n)) return 10;
  if (n < 1) return 1;
  if (n > 50) return 50;
  return n;
}

function collectResults(rows, limit) {
  const results = [];
  const seen = new Set();
  for (const row of rows) {
    if (results.length >= limit) break;
    const item = toResult(row);
    if (!item) continue;
    if (seen.has(item.ref)) continue;
    seen.add(item.ref);
    results.push(item);
  }
  return results;
}

export async function resolve(address, _options, ctx) {
  const match = /^vendor=([^=]+)$/.exec(address);
  if (!match) throw fail('未知的供应商地址', 'OBJECT_INVALID_REF');
  let id;
  try {
    id = decodeURIComponent(match[1]).trim();
  } catch {
    throw fail('供应商 ID 编码无效', 'OBJECT_INVALID_REF');
  }
  if (!id) throw fail('供应商 ID 不能为空', 'OBJECT_INVALID_REF');

  const result = await ctx.mcp.call(VENDOR_TOOL, { id });
  const payload = readPayload(result);
  if (payload === null || payload === undefined || payload.found === false) {
    throw fail('供应商不存在', 'OBJECT_NOT_FOUND');
  }
  const vendor = unwrapVendor(payload);
  if (!isRecord(vendor)) {
    throw fail('上游返回的供应商记录格式无效', 'OBJECT_UPSTREAM_ERROR');
  }
  return { type: 'vendor', data: vendor };
}

export const engine = {
  id: 'gateway.search:' + ADAPTER_ID,
  group: 'gateway.search',
  name: 'beaconmfg',
  displayName: 'BeaconMFG 供应商检索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        '深圳 LED 显示屏 制造商',
        '宁波 注塑模具 工厂',
        '东莞 电子元器件 供应商'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const q = String(query ?? '').trim();
      if (!q) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: '查询词不能为空' }
        };
      }
      try {
        const result = await ctx.mcp.call(SEARCH_TOOL, { query: q });
        const payload = readPayload(result);
        const rows = extractItems(payload);
        const limit = normalizeLimit(options && options.recallLimit);
        const results = collectResults(rows, limit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        const message = error && error.message ? error.message : String(error);
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message }
        };
      }
    }
  }
};
