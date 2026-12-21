const ADAPTER_ID = 'google-flights-search-real-time-fare-75e27b43';
const SOURCES = {
  oneway: 'google_flights_oneway_75e27b43',
  roundtrip: 'google_flights_roundtrip_75e27b43'
};
const AIRPORT_RE = /^[A-Z]{3}$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;
const QUERY_RE = /^\s*([A-Za-z]{3})\s+(?:to|->|-)\s+([A-Za-z]{3}(?:\s*,\s*[A-Za-z]{3})*)\s+(\d{4}-\d{2}-\d{2}(?:\.\.\d{4}-\d{2}-\d{2})?)(?:\s+nights\s+(\d+(?:\.\.\d+)?))?\s*$/;
const ALLOWED_KEYS = new Set(['origin', 'dest', 'depart', 'nights', 'adults', 'index']);
const ROW_KEYS = ['flights', 'results', 'itineraries', 'items'];
const PRICE_KEY = /price|currency|fare|verdict|insight|buy_link/i;
const SUMMARY_KEYS = [
  'airline', 'airlines', 'flight_number', 'flight_numbers',
  'origin', 'destination', 'departure', 'departure_time', 'arrival', 'arrival_time',
  'duration', 'stops', 'price', 'total_price', 'currency',
  'price_range_in_relation_to_other_periods'
];
const ERROR_RULES = [
  [/trial_exhausted|trial.*exhaust/i, 'OBJECT_TRIAL_EXHAUSTED'],
  [/quota|429|rate.?limit/i, 'OBJECT_QUOTA_EXHAUSTED'],
  [/401|unauthorized|forbidden|api[ -]?key|credential/i, 'OBJECT_AUTH_REQUIRED']
];

export function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function singleLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function upstreamError(message) {
  const text = singleLine(message).slice(0, 300) || '上游返回错误';
  for (const [pattern, code] of ERROR_RULES) {
    if (pattern.test(text)) return fail(code, text);
  }
  return fail('OBJECT_UPSTREAM_ERROR', text);
}

function parseAirport(raw) {
  const code = String(raw ?? '').trim().toUpperCase();
  if (!AIRPORT_RE.test(code)) throw fail('OBJECT_INVALID_REF', 'origin 必须是三位机场代码');
  return code;
}

function parseDests(raw) {
  const text = String(raw ?? '').trim();
  if (!text) throw fail('OBJECT_INVALID_REF', 'dest 不能为空');
  const list = text.split(',').map((item) => item.trim().toUpperCase());
  if (list.length > 8) throw fail('OBJECT_INVALID_REF', 'dest 最多包含 8 个机场');
  for (const code of list) {
    if (!AIRPORT_RE.test(code)) throw fail('OBJECT_INVALID_REF', 'dest 中的每一项必须是三位机场代码');
  }
  return [...new Set(list)];
}

function parseDate(raw) {
  const text = String(raw ?? '');
  if (!ISO_RE.test(text)) throw fail('OBJECT_INVALID_REF', `日期格式应为 YYYY-MM-DD：${text}`);
  const date = new Date(`${text}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text) {
    throw fail('OBJECT_INVALID_REF', `无效日期：${text}`);
  }
  return text;
}

function parseDateRange(raw, name) {
  const parts = String(raw ?? '').split('..');
  if (parts.length > 2) throw fail('OBJECT_INVALID_REF', `${name} 日期范围格式应为 起..止`);
  const start = parseDate(parts[0]);
  const end = parts.length === 2 ? parseDate(parts[1]) : start;
  if (start > end) throw fail('OBJECT_INVALID_REF', `${name} 起始日期不能晚于结束日期`);
  return [start, end];
}

function parseNightValue(raw) {
  const value = Number(raw);
  if (!Number.isInteger(value)) throw fail('OBJECT_INVALID_REF', '晚数必须是整数');
  if (value < 1 || value > 60) throw fail('OBJECT_INVALID_REF', '晚数必须在 1 到 60 之间');
  return value;
}

function parseNights(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const parts = String(raw).split('..');
  if (parts.length > 2) throw fail('OBJECT_INVALID_REF', 'nights 格式应为 晚数 或 最少..最多');
  const min = parseNightValue(parts[0]);
  const max = parts.length === 2 ? parseNightValue(parts[1]) : min;
  if (min > max) throw fail('OBJECT_INVALID_REF', 'nights 最小晚数不能大于最大晚数');
  return [min, max];
}

function parseAdults(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (!/^[1-9]$/.test(String(raw))) throw fail('OBJECT_INVALID_REF', 'adults 必须是 1 到 9 的整数');
  return Number(raw);
}

function parseIndex(raw, required) {
  if (raw === null || raw === undefined || raw === '') {
    if (required) throw fail('OBJECT_INVALID_REF', '地址缺少 index');
    return null;
  }
  if (!/^\d{1,3}$/.test(String(raw))) throw fail('OBJECT_INVALID_REF', 'index 必须是 0 到 999 的整数');
  return Number(raw);
}

function validateFields(raw, needIndex) {
  const origin = parseAirport(raw.origin);
  const dests = parseDests(raw.dest);
  const depart = parseDateRange(raw.depart, 'depart');
  const nights = parseNights(raw.nights);
  const adults = parseAdults(raw.adults);
  const index = parseIndex(raw.index, needIndex);
  return { origin, dests, depart, nights, adults, index };
}

function parseRef(type, queryString) {
  const params = new URLSearchParams(queryString);
  for (const key of params.keys()) {
    if (!ALLOWED_KEYS.has(key)) throw fail('OBJECT_INVALID_REF', `未知参数：${key}`);
  }
  const fields = {
    origin: params.get('origin'),
    dest: params.get('dest'),
    depart: params.get('depart'),
    nights: params.get('nights'),
    adults: params.get('adults'),
    index: params.get('index')
  };
  return { type, ...validateFields(fields, true) };
}

function parseNatural(query) {
  const match = QUERY_RE.exec(String(query ?? ''));
  if (!match) {
    throw fail('OBJECT_INVALID_REF', '查询格式：TLV to LCA 2026-10-01 [nights 5..7]');
  }
  return validateFields({
    origin: match[1],
    dest: match[2],
    depart: match[3],
    nights: match[4],
    adults: null,
    index: null
  }, false);
}

function buildArgs(ref) {
  const args = {
    origin: ref.origin,
    destinations: ref.dests,
    departure_date_from: ref.depart[0],
    departure_date_to: ref.depart[1]
  };
  if (ref.nights) {
    args.nights_min = ref.nights[0];
    args.nights_max = ref.nights[1];
  }
  if (ref.adults) args.adults = ref.adults;
  return args;
}

function refFor(type, ref, index) {
  const enc = encodeURIComponent;
  const depart = ref.depart[0] === ref.depart[1] ? ref.depart[0] : ref.depart.join('..');
  const parts = [
    `origin=${enc(ref.origin)}`,
    `dest=${ref.dests.map(enc).join(',')}`,
    `depart=${enc(depart)}`
  ];
  if (ref.nights) {
    parts.push(`nights=${ref.nights[0] === ref.nights[1] ? ref.nights[0] : ref.nights.join('..')}`);
  }
  if (ref.adults) parts.push(`adults=${ref.adults}`);
  if (index !== null && index !== undefined) parts.push(`index=${index}`);
  return `${ADAPTER_ID}@${type}?${parts.join('&')}`;
}

function textOf(result) {
  if (!Array.isArray(result?.content)) return '';
  const block = result.content.find((item) => item?.type === 'text' && typeof item.text === 'string');
  return block ? block.text : '';
}

function payloadOf(result) {
  if (result?.isError) throw upstreamError(textOf(result));
  if (result?.structuredContent !== undefined && result?.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = textOf(result);
  if (!text) throw fail('OBJECT_UPSTREAM_ERROR', '上游未返回内容');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('OBJECT_UPSTREAM_ERROR', '上游返回了无法解析的内容');
  }
}

function checkStatus(payload) {
  const status = String(payload?.search_status ?? '').toLowerCase();
  if (!status) return;
  if (status === 'trial_exhausted') throw fail('OBJECT_TRIAL_EXHAUSTED', '上游免费试用额度已用尽');
  if (status.includes('quota') || status.includes('exhaust')) {
    throw fail('OBJECT_QUOTA_EXHAUSTED', '上游搜索配额已用尽');
  }
  if (status.includes('error') || status.includes('failed')) {
    throw fail('OBJECT_UPSTREAM_ERROR', `上游搜索状态异常：${status}`);
  }
}

function listFrom(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  for (const key of ROW_KEYS) {
    if (Array.isArray(value[key])) return value[key];
  }
  return null;
}

function rowsFrom(payload) {
  if (Array.isArray(payload)) return payload;
  const direct = listFrom(payload);
  if (direct) return direct;
  if (payload?.data !== undefined) return listFrom(payload.data);
  return null;
}

async function callRows(ref, ctx) {
  const source = ref.nights ? SOURCES.roundtrip : SOURCES.oneway;
  const result = await ctx.mcp.call(source, buildArgs(ref));
  const payload = payloadOf(result);
  checkStatus(payload);
  const rows = rowsFrom(payload);
  if (rows === null) throw fail('OBJECT_UPSTREAM_ERROR', '上游响应中没有可识别的结果列表');
  return rows;
}

async function fetchRow(ref, ctx) {
  const rows = await callRows(ref, ctx);
  if (rows.length === 0) throw fail('OBJECT_NOT_FOUND', '未找到符合条件的航班');
  const row = rows[ref.index];
  if (!row || typeof row !== 'object') {
    throw fail('OBJECT_NOT_FOUND', `结果序号 index=${ref.index} 超出范围，共 ${rows.length} 条`);
  }
  return row;
}

function flightData(row) {
  return { ...row, fetched_at: new Date().toISOString() };
}

function priceData(row) {
  const data = {};
  for (const [key, value] of Object.entries(row)) {
    if (PRICE_KEY.test(key)) data[key] = value;
  }
  if (Object.keys(data).length === 0) return null;
  data.fetched_at = new Date().toISOString();
  return data;
}

function scalar(value) {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return JSON.stringify(value);
}

function summarize(row) {
  const parts = [];
  for (const key of SUMMARY_KEYS) {
    if (row?.[key] !== undefined && row?.[key] !== null) {
      parts.push(`${key}=${singleLine(scalar(row[key]))}`);
    }
  }
  if (parts.length > 0) return singleLine(parts.join(' | ')).slice(0, 600);
  return singleLine(JSON.stringify(row)).slice(0, 600);
}

function recallLimit(options) {
  const raw = Number(options?.recallLimit);
  if (!Number.isFinite(raw) || raw <= 0) return 5;
  return Math.min(Math.floor(raw), 20);
}

export async function resolve(address, { signal, version } = {}, ctx) {
  const match = /^(flight|price)\?(.+)$/.exec(String(address ?? ''));
  if (!match) throw fail('OBJECT_INVALID_REF', '未知地址，应为 flight?... 或 price?...');
  const ref = parseRef(match[1], match[2]);
  const row = await fetchRow(ref, ctx);

  if (match[1] === 'flight') {
    return {
      type: 'flight',
      data: flightData(row),
      links: {
        price: {
          ref: refFor('price', ref, ref.index),
          text: '该航班行程的实时票价与价格判断'
        }
      }
    };
  }

  const data = priceData(row);
  if (!data) throw fail('OBJECT_NOT_FOUND', '该航班结果中没有票价相关信息');
  return {
    type: 'price',
    data,
    links: {
      flight: {
        ref: refFor('flight', ref, ref.index),
        text: '票价对应的航班行程'
      }
    }
  };
}

export const engine = {
  id: 'gateway.search:google-flights-search-real-time-fare-75e27b43',
  group: 'gateway.search',
  name: 'google_flights_real_time_fares',
  displayName: 'Google Flights 实时票价',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'TLV to LCA 2026-10-01',
        'TLV to FCO 2026-05-01..2026-05-31 nights 5..7'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const ref = parseNatural(query);
        const rows = await callRows(ref, ctx);
        const limit = recallLimit(options);
        const results = rows.slice(0, limit).map((row, index) => ({
          ref: refFor('flight', ref, index),
          text: summarize(row)
        }));
        if (results.length === 0) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'api', message: '未找到符合条件的航班' }
          };
        }
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: singleLine(error?.message || '搜索失败') }
        };
      }
    }
  }
};
