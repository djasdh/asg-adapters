const ADAPTER_ID = 'entityscout-secretary-of-state-busin-54f3d24f';
const SEARCH_ENGINE_ID = `gateway.search:${ADAPTER_ID}`;
const ROW_KEYS = ['results', 'entities', 'companies', 'filings', 'items', 'records', 'data'];
const NAME_KEYS = ['companyName', 'legalName', 'entityName', 'businessName', 'organizationName', 'name'];
const COUNTRY_KEYS = ['country', 'countryCode', 'country_code'];
const JURISDICTION_KEYS = ['jurisdiction', 'state', 'stateCode', 'state_code'];
const REGISTRATION_KEYS = ['registrationNumber', 'registration_number', 'entityNumber', 'companyNumber', 'fileNumber', 'cin', 'id'];
const STATUS_KEYS = ['status', 'entityStatus', 'companyStatus'];
const TYPE_KEYS = ['entityType', 'companyType', 'type'];

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function looksObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function scalar(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

function pick(object, keys) {
  for (const key of keys) {
    const value = object?.[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function codeOf(value) {
  if (looksObject(value)) return scalar(pick(value, ['code', 'abbr', 'abbreviation', 'name']));
  return scalar(value);
}

function companyName(row) {
  return scalar(pick(row, NAME_KEYS));
}

function countryOf(row) {
  return codeOf(pick(row, COUNTRY_KEYS));
}

function jurisdictionOf(row) {
  return codeOf(pick(row, JURISDICTION_KEYS));
}

function registrationOf(row) {
  return scalar(pick(row, REGISTRATION_KEYS));
}

function directRows(payload) {
  if (Array.isArray(payload)) return payload.filter(looksObject);
  for (const key of ROW_KEYS) {
    if (Array.isArray(payload?.[key])) return payload[key].filter(looksObject);
  }
  return null;
}

function rowsOf(payload, depth = 0) {
  const direct = directRows(payload);
  if (direct) return direct;
  if (!looksObject(payload) || depth >= 2) return [];
  for (const key of ROW_KEYS) {
    const nested = rowsOf(payload[key], depth + 1);
    if (nested.length > 0) return nested;
  }
  return [];
}

function decodePayload(response) {
  if (response.structuredContent !== undefined && response.structuredContent !== null) {
    return response.structuredContent;
  }
  const parts = Array.isArray(response.content) ? response.content : [];
  for (const part of parts) {
    if (part?.type !== 'text' || typeof part.text !== 'string') continue;
    try {
      return JSON.parse(part.text);
    } catch {
      // 继续尝试下一个文本块
    }
  }
  throw fail('上游响应不是可解析的 JSON', 'OBJECT_UPSTREAM_ERROR');
}

function messageOf(response) {
  const structured = response?.structuredContent;
  const structuredMessage = scalar(pick(structured, ['error', 'message', 'detail']));
  if (structuredMessage) return structuredMessage;
  const parts = Array.isArray(response?.content) ? response.content : [];
  const text = parts
    .map(part => (part?.type === 'text' ? scalar(part.text) : ''))
    .filter(Boolean)
    .join(' ');
  return text || '上游工具返回错误';
}

function isAuthMessage(message) {
  return /(?:auth|token|401|403|unauthori[sz]ed|forbidden)/i.test(message);
}

function upstreamFailure(response) {
  const message = messageOf(response);
  if (isAuthMessage(message)) return fail(message, 'OBJECT_AUTH_REQUIRED');
  return fail(message, 'OBJECT_UPSTREAM_ERROR');
}

async function callTool(ctx, tool, args) {
  let response;
  try {
    response = await ctx.mcp.call(tool, args);
  } catch (error) {
    const message = error?.message || '上游调用失败';
    throw fail(message, isAuthMessage(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR');
  }
  if (response?.isError) throw upstreamFailure(response);
  if (!response) throw fail('上游未返回结果', 'OBJECT_UPSTREAM_ERROR');
  return decodePayload(response);
}

function encodePart(value) {
  return encodeURIComponent(value || '-');
}

function decodePart(value) {
  return value === '-' ? '' : decodeURIComponent(value);
}

function buildCompanyRef(row) {
  const name = companyName(row);
  if (!name) return null;
  return `company=${encodePart(countryOf(row))}:${encodePart(jurisdictionOf(row))}:${encodePart(name)}`;
}

function parseCompanyAddress(address) {
  const match = /^company=([^:]*):([^:]*):(.+)$/.exec(address);
  if (!match) return null;
  try {
    return {
      country: decodePart(match[1]),
      jurisdiction: decodePart(match[2]),
      name: decodePart(match[3]),
    };
  } catch {
    return null;
  }
}

function norm(value) {
  return scalar(value)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function sameValue(left, right) {
  return !left || !right || norm(left) === norm(right);
}

function matchesPlace(row, country, jurisdiction) {
  return sameValue(countryOf(row), country) && sameValue(jurisdictionOf(row), jurisdiction);
}

function selectCompany(rows, target) {
  const exact = rows.filter(row => norm(companyName(row)) === norm(target.name));
  const candidates = exact.length > 0 ? exact : (rows.length === 1 ? rows : []);
  const placed = candidates.find(row => matchesPlace(row, target.country, target.jurisdiction));
  if (placed) return placed;
  return exact.length === 1 ? exact[0] : null;
}

function companyText(row) {
  const place = [countryOf(row), jurisdictionOf(row), scalar(pick(row, ['city']))]
    .filter(Boolean)
    .join(' ');
  const registration = registrationOf(row);
  const parts = [
    companyName(row),
    registration ? `登记号 ${registration}` : '',
    place,
    scalar(pick(row, STATUS_KEYS)),
    scalar(pick(row, TYPE_KEYS)),
  ];
  return parts.filter(Boolean).join(' · ').replace(/\s+/g, ' ');
}

async function resolveCompany(address, ctx) {
  const target = parseCompanyAddress(address);
  if (!target) throw fail('未知地址', 'OBJECT_INVALID_REF');
  const args = { companyNames: [target.name], maxResults: 5 };
  if (target.country) args.countries = [target.country];
  if (target.jurisdiction) args.jurisdictions = [target.jurisdiction];
  const payload = await callTool(ctx, 'search_business_entities', args);
  const row = selectCompany(rowsOf(payload), target);
  if (!row) throw fail('未找到对应企业', 'OBJECT_NOT_FOUND');
  return { type: 'company', data: row };
}

async function resolveLatestFilings(ctx) {
  const payload = await callTool(ctx, 'discover_new_business_filings', { maxResults: 20 });
  return { type: 'filing', data: { items: rowsOf(payload) } };
}

export async function resolve(address, options, ctx) {
  if (address === 'filing=latest') return resolveLatestFilings(ctx);
  return resolveCompany(address, ctx);
}

export const engine = {
  id: SEARCH_ENGINE_ID,
  group: 'gateway.search',
  name: 'entityscout',
  displayName: 'EntityScout 企业登记搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Apple Inc', 'Tesco PLC'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const text = scalar(query);
      if (!text) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: '查询词不能为空' },
        };
      }
      try {
        const limit = Math.max(1, Math.min(Number(options?.recallLimit) || 10, 25));
        const payload = await callTool(ctx, 'search_business_entities', {
          companyNames: [text],
          maxResults: limit,
        });
        const results = [];
        const seen = new Set();
        for (const row of rowsOf(payload)) {
          const ref = buildCompanyRef(row);
          if (!ref || seen.has(ref)) continue;
          seen.add(ref);
          results.push({ ref: `${ADAPTER_ID}@${ref}`, text: companyText(row) });
          if (results.length >= limit) break;
        }
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || '搜索失败' },
        };
      }
    },
  },
};
