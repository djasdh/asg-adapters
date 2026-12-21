const ADAPTER_ID = 'carbon-node-uk-ghg-desnz-carbon-acco-0b1caec5';
const TOOL = 'search_uk_factors';

const FACTOR_HINT_KEYS = [
  'id',
  'factor_id',
  'factorId',
  'slug',
  'code',
  'name',
  'title',
  'label',
  'catalog_url',
  'catalogUrl',
  'url',
];

const ARRAY_HINT_KEYS = ['results', 'factors', 'items', 'matches', 'records', 'data'];

function fail(message, code) {
  return Object.assign(new Error(message), code ? { code } : {});
}

function isRecord(value) {
  return value !== null && typeof value === 'object';
}

function safeDecode(value) {
  try {
    const decoded = decodeURIComponent(value).trim();
    return decoded || null;
  } catch {
    return null;
  }
}

function looksLikeFactor(value) {
  if (!isRecord(value) || Array.isArray(value)) return false;
  return FACTOR_HINT_KEYS.some((key) => {
    const field = value[key];
    return typeof field === 'string' || typeof field === 'number';
  });
}

function scanFactors(node, depth) {
  if (depth > 3 || !isRecord(node)) return [];
  if (Array.isArray(node)) return node.filter(looksLikeFactor);
  for (const key of Object.keys(node)) {
    const found = scanFactors(node[key], depth + 1);
    if (found.length > 0) return found;
  }
  return [];
}

function lookupFactors(payload) {
  if (Array.isArray(payload)) return payload.filter(looksLikeFactor);
  if (!isRecord(payload)) return [];
  for (const key of ARRAY_HINT_KEYS) {
    const found = scanFactors(payload[key], 0);
    if (found.length > 0) return found;
  }
  return scanFactors(payload, 0);
}

function textContent(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter((item) => item && item.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n');
}

function parsePayload(result) {
  if (result && result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = textContent(result).trim();
  if (!text) throw new Error('上游返回为空');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游返回不是 JSON');
  }
}

function upstreamErrorText(result) {
  return textContent(result).trim() || '上游工具调用失败';
}

function signalOf(options) {
  return options && options.signal ? options.signal : undefined;
}

async function readSearch(ctx, keyword, signal) {
  if (!ctx || !ctx.mcp || typeof ctx.mcp.call !== 'function') {
    throw new Error('MCP 上下文不可用');
  }
  const args = { keyword };
  const result = signal
    ? await ctx.mcp.call(TOOL, args, { signal })
    : await ctx.mcp.call(TOOL, args);
  if (result && result.isError) throw new Error(upstreamErrorText(result));
  return parsePayload(result);
}

function isAuthError(error) {
  const message = String((error && error.message) || '');
  return /401|403|unauthori[sz]ed|forbidden|api[\s_-]?key|subscription|oauth|bearer/i.test(message);
}

function catalogUrlOf(factor) {
  for (const key of ['catalog_url', 'catalogUrl', 'catalog', 'url', 'permalink', 'link']) {
    const value = factor[key];
    if (typeof value === 'string' && /^https?:\/\//i.test(value)) return value;
  }
  return null;
}

function slugFromUrl(url) {
  if (typeof url !== 'string' || !url) return null;
  try {
    const parts = new URL(url).pathname.split('/').filter(Boolean);
    if (parts.length === 0) return null;
    return safeDecode(parts[parts.length - 1]);
  } catch {
    return null;
  }
}

function factorSlug(factor) {
  for (const key of ['id', 'factor_id', 'factorId', 'slug', 'code']) {
    const value = factor[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return slugFromUrl(catalogUrlOf(factor));
}

function normalizeId(value) {
  return String(value == null ? '' : value).trim().toLowerCase();
}

function keywordFor(slug) {
  const text = slug.trim();
  if (/^https?:\/\//i.test(text)) {
    const fromUrl = slugFromUrl(text);
    return fromUrl ? fromUrl.replace(/[-_]+/g, ' ') : text;
  }
  return text.replace(/[-_]+/g, ' ');
}

function positiveInt(value) {
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) return null;
  return number;
}

function candidateText(factor, url) {
  const parts = [];
  for (const key of ['name', 'title', 'label', 'activity', 'description']) {
    const value = factor[key];
    if (typeof value === 'string' && value.trim()) parts.push(value.trim());
  }
  if (url) parts.push(url);
  if (parts.length === 0) parts.push(JSON.stringify(factor));
  return parts.join(' — ').replace(/\s+/g, ' ').slice(0, 600);
}

function buildCandidates(factors) {
  const candidates = [];
  const seen = new Set();
  for (const factor of factors) {
    const slug = factorSlug(factor);
    if (!slug) continue;
    const key = slug.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push({
      slug,
      factor,
      ref: `${ADAPTER_ID}@carbon=${encodeURIComponent(slug)}`,
      text: candidateText(factor, catalogUrlOf(factor)),
    });
  }
  return candidates;
}

function parseCarbonRef(address) {
  if (typeof address !== 'string') return null;
  const match = /^carbon=(.+)$/.exec(address);
  return match ? safeDecode(match[1]) : null;
}

function findExactFactor(factors, slug) {
  const target = normalizeId(slug);
  for (const factor of factors) {
    const id = factorSlug(factor);
    if (id && normalizeId(id) === target) return factor;
  }
  return null;
}

export async function resolve(address, options, ctx) {
  const slug = parseCarbonRef(address);
  if (!slug) throw fail('未知或无效的 carbon 地址', 'OBJECT_INVALID_REF');
  let factors;
  try {
    factors = lookupFactors(await readSearch(ctx, keywordFor(slug), signalOf(options)));
  } catch (error) {
    if (isAuthError(error)) throw fail('上游需要有效的 Carbon Node 凭据', 'OBJECT_AUTH_REQUIRED');
    throw error instanceof Error ? error : new Error(String(error));
  }
  const hit = findExactFactor(factors, slug);
  if (!hit) throw fail(`未找到匹配的排放因子：${slug}`, 'OBJECT_NOT_FOUND');
  return { type: 'carbon', data: hit };
}

export const engine = {
  id: 'gateway.search:carbon-uk',
  group: 'gateway.search',
  name: 'carbon-uk',
  displayName: '英国碳排因子搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['natural gas kWh', 'petrol litres', 'UK electricity supplier'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const text = String(query == null ? '' : query).trim();
        if (!text) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'api', message: '查询不能为空' },
          };
        }
        const payload = await readSearch(ctx, text, signalOf(options));
        const candidates = buildCandidates(lookupFactors(payload));
        const limit = positiveInt(options && options.recallLimit);
        const picked = limit ? candidates.slice(0, limit) : candidates;
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: picked.map(({ ref, text: summary }) => ({ ref, text: summary })),
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: 'api',
            message: error instanceof Error ? error.message : String(error),
          },
        };
      }
    },
  },
};
