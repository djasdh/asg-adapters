const ADAPTER = 'lastscanned-package-container-tracki-10727880';
const TRACK_TOOL = 'lastscanned_track_package';
const CARRIERS_TOOL = 'lastscanned_list_carriers';

const PACKAGE_RE = /^package=([A-Za-z0-9][A-Za-z0-9-]{3,63})$/;
const CARRIER_RE = /^carrier=([a-z0-9][a-z0-9_-]{0,63})$/;
const CARRIER_CODE_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const AUTH_RE = /401|402|403|unauthor|forbidden|payment|quota|api.?key|oauth|token|rate.?limit|sign.?in/i;
const MISSING_RE = /404|not found|no (?:matching )?(?:tracking|shipment|package|carrier|data)|unknown/i;

function fail(code, message) {
  const error = new Error(message || '读取失败');
  if (code) error.code = code;
  return error;
}

function textOf(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .map((part) => (part && typeof part.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join('\n')
    .trim();
}

function failureFromMessage(message) {
  const text = String(message || '上游读取失败').trim();
  if (AUTH_RE.test(text)) return fail('OBJECT_AUTH_REQUIRED', text);
  if (MISSING_RE.test(text)) return fail('OBJECT_NOT_FOUND', text);
  return fail(undefined, text);
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function decodeResult(result) {
  if (result?.isError) throw failureFromMessage(textOf(result));
  let value = result?.structuredContent;
  if (value === undefined || value === null) value = parseJson(textOf(result));
  if (typeof value === 'string') value = parseJson(value);
  if (!value || typeof value !== 'object') {
    throw fail(undefined, '上游返回内容不是可解析的数据');
  }
  return value;
}

async function callTool(name, args, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(name, args);
  } catch (error) {
    if (error?.code) throw error;
    throw failureFromMessage(error?.message);
  }
  return decodeResult(result);
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function looksLikeTracking(value) {
  return (
    isRecord(value) &&
    ('trackingNumber' in value || 'tracking_number' in value || Array.isArray(value.events))
  );
}

function extractTracking(payload) {
  const roots = Array.isArray(payload)
    ? payload
    : [payload, payload.package, payload.shipment, payload.result, payload.data];
  return roots.find(looksLikeTracking) || null;
}

function packageData(record) {
  const number = record.trackingNumber ?? record.tracking_number;
  if (typeof number !== 'string' || !number) return null;
  return record.trackingNumber ? record : { ...record, trackingNumber: number };
}

async function resolvePackage(address, ctx) {
  const match = PACKAGE_RE.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '包裹地址格式应为 package=<运单号>');
  const payload = await callTool(TRACK_TOOL, { tracking_number: match[1] }, ctx);
  const record = packageData(extractTracking(payload));
  if (!record) throw fail('OBJECT_NOT_FOUND', `未找到运单 ${match[1]} 的跟踪记录`);
  return { type: 'package', data: record };
}

function normalizeCarrier(value) {
  if (!isRecord(value) || typeof value.code !== 'string') return null;
  const code = value.code.toLowerCase();
  return CARRIER_CODE_RE.test(code) ? { ...value, code } : null;
}

function carrierList(payload) {
  if (Array.isArray(payload)) return payload;
  const candidates = [payload.carriers, payload.results, payload.data?.carriers, payload.data];
  const list = candidates.find(Array.isArray);
  if (!list) throw fail(undefined, '上游承运商列表格式无法解析');
  return list;
}

async function resolveCarrier(address, ctx) {
  const match = CARRIER_RE.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '承运商地址格式应为 carrier=<承运商代码>');
  const payload = await callTool(CARRIERS_TOOL, {}, ctx);
  const carriers = carrierList(payload).map(normalizeCarrier).filter(Boolean);
  const carrier = carriers.find((item) => item.code === match[1]);
  if (!carrier) throw fail('OBJECT_NOT_FOUND', `承运商 ${match[1]} 不在上游目录中`);
  return { type: 'carrier', data: carrier };
}

export async function resolve(address, { signal, version }, ctx) {
  void signal;
  void version;
  if (typeof address !== 'string') throw fail('OBJECT_INVALID_REF', '地址必须是字符串');
  if (address.startsWith('package=')) return resolvePackage(address, ctx);
  if (address.startsWith('carrier=')) return resolveCarrier(address, ctx);
  throw fail('OBJECT_INVALID_REF', `未知地址: ${address}`);
}

function carrierLine(carrier) {
  const name = carrier.name || carrier.code;
  const region = carrier.region ? ` (${carrier.region})` : '';
  return `${carrier.code} — ${name}${region}`;
}

function scoreCarrier(carrier, query) {
  const code = carrier.code.toLowerCase();
  const name = String(carrier.name || '').toLowerCase();
  if (code === query) return 0;
  if (code.startsWith(query)) return 1;
  if (name.startsWith(query)) return 2;
  return 3;
}

function rankCarriers(carriers, rawQuery, rawLimit) {
  const query = String(rawQuery || '').trim().toLowerCase();
  if (!query) return [];
  const tokens = query.split(/\s+/).filter(Boolean);
  const limit = Math.min(Math.max(Number.parseInt(rawLimit, 10) || 10, 1), 50);
  return carriers
    .filter((carrier) => {
      const haystack = `${carrier.code} ${carrier.name || ''} ${carrier.region || ''}`.toLowerCase();
      return tokens.every((token) => haystack.includes(token));
    })
    .sort(
      (a, b) => scoreCarrier(a, query) - scoreCarrier(b, query) || a.code.localeCompare(b.code)
    )
    .slice(0, limit);
}

async function searchCarriers(query, options, ctx) {
  const started = Date.now();
  try {
    const payload = await callTool(CARRIERS_TOOL, {}, ctx);
    const carriers = carrierList(payload).map(normalizeCarrier).filter(Boolean);
    const results = rankCarriers(carriers, query, options?.recallLimit).map((carrier) => ({
      ref: `${ADAPTER}@carrier=${carrier.code}`,
      text: carrierLine(carrier),
    }));
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: error?.message || '承运商检索失败' },
    };
  }
}

export const engine = {
  id: `gateway.search:${ADAPTER}`,
  group: 'gateway.search',
  name: ADAPTER,
  displayName: 'lastscanned 承运商检索',
  capabilities: () => [
    { category: 'general', requiresQuery: true, examples: ['usps', 'fedex', 'yunexpress'] },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      return searchCarriers(query, options, ctx);
    },
  },
};
