const ADAPTER_ID = 'the-profound-agency-2d42cf7d';
const TOOL = 'search_placements';

const NAME_KEYS = ['name', 'publication', 'publication_name', 'publicationName', 'title', 'domain', 'site', 'website'];
const ID_KEYS = ['id', 'placement_id', 'placementId', 'publication_id', 'publicationId', 'slug', 'key'];
const ARRAY_KEYS = ['placements', 'publications', 'results', 'items', 'data', 'rows', 'matches', 'records'];
const SUMMARY_KEYS = [
  'category', 'categories', 'region', 'country', 'language',
  'domain_authority', 'domainAuthority', 'da',
  'domain_rating', 'domainRating', 'dr',
  'price', 'price_usd', 'priceUSD', 'turnaround_days', 'turnaround',
  'description', 'summary'
];

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function isRecord(value) {
  if (value === null) return false;
  if (typeof value !== 'object') return false;
  return !Array.isArray(value);
}

function compact(value, max = 500) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1))}…`;
}

function usableScalar(value) {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function compactValue(value, max) {
  if (Array.isArray(value)) {
    const text = value.map((item) => usableScalar(item)).filter(Boolean).join(', ');
    return compact(text, max);
  }
  if (isRecord(value)) {
    try {
      return compact(JSON.stringify(value), max);
    } catch {
      return '';
    }
  }
  return compact(usableScalar(value), max);
}

function pickString(record, keys) {
  for (const key of keys) {
    const text = usableScalar(record[key]);
    if (text) return text;
  }
  return '';
}

function nameOf(record) {
  return pickString(record, NAME_KEYS);
}

function idOf(record) {
  return pickString(record, ID_KEYS);
}

function labelOf(record) {
  return nameOf(record) || idOf(record);
}

function refOf(record) {
  const token = idOf(record) || nameOf(record);
  if (!token) return null;
  return `${ADAPTER_ID}@agency=${encodeURIComponent(token)}`;
}

function summaryOf(record) {
  const pieces = [];
  const label = labelOf(record);
  if (label) pieces.push(label);
  for (const key of SUMMARY_KEYS) {
    const text = compactValue(record[key], 140);
    if (text) pieces.push(`${key}: ${text}`);
  }
  return compact(pieces.join('；'), 600);
}

function textContent(raw) {
  if (!Array.isArray(raw.content)) return '';
  return raw.content
    .filter((part) => part && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function upstreamError(raw) {
  const text = compact(textContent(raw), 300);
  return fail(text ? `上游错误：${text}` : '上游工具返回错误', 'UPSTREAM_ERROR');
}

function parseTextPayload(raw) {
  const text = textContent(raw);
  if (!text) throw fail('上游未返回内容', 'UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游返回了非 JSON 文本，无法转换为对象', 'UPSTREAM_ERROR');
  }
}

function decodeResult(raw) {
  if (!isRecord(raw)) throw fail('上游返回为空或格式异常', 'UPSTREAM_ERROR');
  if (raw.isError) throw upstreamError(raw);
  if (raw.structuredContent !== undefined && raw.structuredContent !== null) {
    return raw.structuredContent;
  }
  return parseTextPayload(raw);
}

async function callSearch(args, signal, ctx) {
  let raw;
  try {
    raw = await ctx.mcp.call(TOOL, args, { signal });
  } catch (error) {
    if (error?.code === 'OBJECT_AUTH_REQUIRED') throw error;
    throw fail(`调用上游 ${TOOL} 失败：${error?.message || '未知错误'}`, 'UPSTREAM_ERROR');
  }
  return decodeResult(raw);
}

function recordsFromArray(value) {
  const records = value.filter(isRecord);
  return records.length > 0 ? records : null;
}

function recordsFromObject(obj, depth) {
  for (const key of ARRAY_KEYS) {
    if (key in obj) {
      const found = findRecords(obj[key], depth + 1);
      if (found) return found;
    }
  }
  for (const nested of Object.values(obj)) {
    const found = findRecords(nested, depth + 1);
    if (found) return found;
  }
  return null;
}

function findRecords(value, depth = 0) {
  if (Array.isArray(value)) return recordsFromArray(value);
  if (depth > 4) return null;
  if (!isRecord(value)) return null;
  return recordsFromObject(value, depth);
}

function decodeRefToken(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function parseAgencyRef(address) {
  if (typeof address !== 'string') {
    throw fail('地址必须是字符串', 'OBJECT_INVALID_REF');
  }
  const match = /^agency=(.+)$/.exec(address);
  if (!match) {
    throw fail('未知地址，应为 agency=<媒体名称或上游 ID>', 'OBJECT_INVALID_REF');
  }
  const token = decodeRefToken(match[1]).trim();
  if (!token) {
    throw fail('媒体名称或 ID 不能为空', 'OBJECT_INVALID_REF');
  }
  return token;
}

function normalizeKey(value) {
  return String(value).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

function keyMatches(key, needle, normalizedNeedle) {
  if (!key) return false;
  if (key.toLowerCase() === needle) return true;
  return Boolean(normalizedNeedle) && normalizeKey(key) === normalizedNeedle;
}

function matches(record, token) {
  const needle = token.trim().toLowerCase();
  const normalizedNeedle = normalizeKey(needle);
  const keys = [idOf(record), nameOf(record)];
  for (const key of keys) {
    if (keyMatches(key, needle, normalizedNeedle)) return true;
  }
  return false;
}

function tokenize(query) {
  if (typeof query !== 'string') return [];
  return query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).slice(0, 12);
}

function haystack(record) {
  try {
    return `${refOf(record) || ''} ${JSON.stringify(record)}`.toLowerCase();
  } catch {
    return labelOf(record).toLowerCase();
  }
}

function scoreRecord(record, searchable, tokens) {
  const label = labelOf(record).toLowerCase();
  let score = 0;
  for (const token of tokens) {
    if (searchable.includes(token)) {
      score += 1;
      if (label.includes(token)) score += 1;
    }
  }
  return score;
}

function clampLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 20;
  return Math.min(50, Math.max(1, Math.trunc(number)));
}

function rankRecords(records, tokens, recallLimit) {
  const limit = clampLimit(recallLimit);
  const ranked = [];
  for (const record of records) {
    const ref = refOf(record);
    if (!ref) continue;
    const score = scoreRecord(record, haystack(record), tokens);
    if (score > 0) ranked.push({ score, ref, text: summaryOf(record) });
  }
  ranked.sort((left, right) => right.score - left.score);
  return ranked.slice(0, limit).map(({ ref, text }) => ({ ref, text }));
}

export async function resolve(address, options, ctx) {
  const token = parseAgencyRef(address);
  const payload = await callSearch({}, options?.signal, ctx);
  const records = findRecords(payload) || [];
  const record = records.find((item) => matches(item, token));
  if (!record) {
    throw fail(`未在 search_placements 当前返回结果中找到媒体：${token}`, 'OBJECT_NOT_FOUND');
  }
  return { type: 'agency', data: record };
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: 'the-profound-agency',
  displayName: 'The Profound Agency 媒体搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['startups', 'beauty', 'Mid-Day', 'Detroit technology']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const tokens = tokenize(query);
        if (tokens.length === 0) throw fail('查询不能为空', 'INVALID_QUERY');
        const payload = await callSearch({}, options?.signal, ctx);
        const records = findRecords(payload) || [];
        const results = rankRecords(records, tokens, options?.recallLimit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: compact(error?.message || '搜索失败', 300) }
        };
      }
    }
  }
};
