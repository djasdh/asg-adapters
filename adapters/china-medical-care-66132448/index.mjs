const ADAPTER_ID = 'china-medical-care-66132448';
const DEFAULT_TOP_K = 10;
const MAX_TOP_K = 50;

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function notFound(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_NOT_FOUND' });
}

function textContent(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function toolFailure(result) {
  const message = textContent(result) || '上游工具返回错误';
  const authPattern = /auth|unauthor|forbidden|401|403|api[ _-]?key|credential/i;
  const code = authPattern.test(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR';
  return Object.assign(new Error(message), { code });
}

async function callTool(ctx, source, args) {
  const result = await ctx.mcp.call(source, args);
  if (!result) throw new Error('上游未返回结果');
  if (result.isError) throw toolFailure(result);
  if (result.structuredContent != null) return result.structuredContent;
  const text = textContent(result);
  if (!text) throw new Error('上游返回空内容');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游文本内容不是合法 JSON');
  }
}

function splitAddress(address) {
  const raw = String(address ?? '');
  const queryIndex = raw.indexOf('?');
  if (queryIndex === -1) return { path: raw, params: {} };
  const params = {};
  for (const [key, value] of new URLSearchParams(raw.slice(queryIndex + 1))) {
    params[key] = value;
  }
  return { path: raw.slice(0, queryIndex), params };
}

function assertOnly(params, allowed) {
  const allowedSet = new Set(allowed);
  for (const key of Object.keys(params)) {
    if (!allowedSet.has(key)) throw invalidRef(`不支持的参数: ${key}`);
  }
}

function parseIntValue(value, name, min) {
  if (!/^\d+$/.test(String(value ?? ''))) throw invalidRef(`${name} 必须是整数`);
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < min) throw invalidRef(`${name} 超出允许范围`);
  return number;
}

function parseBoolean(value, name) {
  const normalized = String(value ?? '').toLowerCase();
  if (normalized === 'true' || normalized === '1') return true;
  if (normalized === 'false' || normalized === '0') return false;
  throw invalidRef(`${name} 只能为 true 或 false`);
}

function buildHospitalArgs(params) {
  assertOnly(params, ['city', 'specialty', 'region', 'has_precision_ward', 'limit']);
  const args = {};
  for (const key of ['city', 'specialty', 'region']) {
    if (params[key]) args[key] = params[key];
  }
  if (params.has_precision_ward !== undefined) {
    args.has_precision_ward = parseBoolean(params.has_precision_ward, 'has_precision_ward');
  }
  if (params.limit !== undefined) {
    args.limit = parseIntValue(params.limit, 'limit', 1);
  }
  return args;
}

function buildCostArgs(params) {
  assertOnly(params, ['procedure', 'category', 'city']);
  const args = {};
  for (const key of ['procedure', 'category', 'city']) {
    if (params[key]) args[key] = params[key];
  }
  return args;
}

function buildGuideHitArgs(params) {
  assertOnly(params, ['query', 'rank', 'k']);
  const query = String(params.query ?? '').trim();
  if (!query) throw invalidRef('query 不能为空');
  const k = params.k === undefined ? DEFAULT_TOP_K : parseIntValue(params.k, 'k', 1);
  if (k > MAX_TOP_K) throw invalidRef(`k 不能超过 ${MAX_TOP_K}`);
  const rank = parseIntValue(params.rank, 'rank', 0);
  if (rank >= k) throw invalidRef('rank 必须小于 k');
  return { query, rank, k };
}

async function readHospitalDirectory(params, ctx) {
  const args = buildHospitalArgs(params);
  const data = await callTool(ctx, 'cmc_lookup_partner_hospitals', args);
  return { type: 'hospital-directory', data };
}

async function readCostBenchmark(params, ctx) {
  const args = buildCostArgs(params);
  const data = await callTool(ctx, 'cmc_estimate_china_4tier_cost', args);
  return { type: 'cost-benchmark', data };
}

async function readSingleton(ctx, source, type) {
  const data = await callTool(ctx, source, {});
  return { type, data };
}

async function readExactSingleton(params, ctx, source, type) {
  assertOnly(params, []);
  return readSingleton(ctx, source, type);
}

function extractHits(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return [];
  for (const key of ['results', 'hits', 'items', 'sections', 'matches']) {
    if (Array.isArray(data[key])) return data[key];
  }
  return [];
}

async function searchGuide(ctx, query, topK) {
  const data = await callTool(ctx, 'cmc_search_guide', { query, top_k: topK });
  return extractHits(data);
}

async function readGuideHit(params, ctx) {
  const { query, rank, k } = buildGuideHitArgs(params);
  const hits = await searchGuide(ctx, query, k);
  if (rank >= hits.length) throw notFound('该检索位置没有指南命中');
  const hit = hits[rank];
  if (!hit || typeof hit !== 'object' || Array.isArray(hit)) {
    throw new Error('上游检索命中格式异常');
  }
  return { type: 'guide-hit', data: hit };
}

export async function resolve(address, _options, ctx) {
  const { path, params } = splitAddress(address);
  switch (path) {
    case 'hospital-directory':
      return readHospitalDirectory(params, ctx);
    case 'cost-benchmark':
      return readCostBenchmark(params, ctx);
    case 'precision-platforms':
      return readExactSingleton(params, ctx, 'cmc_precision_platforms', 'precision-platforms');
    case 'guide-toc':
      return readExactSingleton(params, ctx, 'cmc_list_guide_sections', 'guide-toc');
    case 'freshness':
      return readExactSingleton(params, ctx, 'cmc_content_freshness', 'freshness');
    case 'guide-hit':
      return readGuideHit(params, ctx);
    default:
      throw invalidRef('未知或不受支持的地址');
  }
}

function normalizeTopK(limit) {
  const number = Number(limit);
  if (!Number.isFinite(number) || number < 1) return DEFAULT_TOP_K;
  return Math.min(Math.floor(number), MAX_TOP_K);
}

function pickString(hit, keys) {
  if (!hit || typeof hit !== 'object') return '';
  for (const key of keys) {
    if (typeof hit[key] === 'string' && hit[key].trim()) return hit[key];
  }
  return '';
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function hitText(hit, query, rank) {
  const title = pickString(hit, ['title', 'section_title', 'chapter_title', 'name', 'heading']);
  const body = pickString(hit, ['snippet', 'excerpt', 'summary', 'description', 'text', 'content']);
  const id = pickString(hit, ['section_id', 'sectionId', 'id', 'slug']);
  const url = pickString(hit, ['url', 'source_url', 'canonical_url', 'link']);
  const parts = [title, body, id, url].filter(Boolean).map(oneLine);
  const fallback = `${oneLine(query)} 的指南检索结果 ${rank + 1}`;
  return (parts.join(' — ') || fallback).slice(0, 1200);
}

function errorMessage(error) {
  return String(error?.message || error || '未知错误');
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: '中国医疗关怀指南',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['来华就医签证 S1 S2', 'CAR-T 治疗流程', 'PET-CT 检查准备']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const normalizedQuery = String(query ?? '').trim();
        if (!normalizedQuery) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'invalid', message: '查询词不能为空' }
          };
        }
        const topK = normalizeTopK(options?.recallLimit);
        const hits = await searchGuide(ctx, normalizedQuery, topK);
        const results = hits.slice(0, topK).map((hit, index) => ({
          ref: `${ADAPTER_ID}@guide-hit?query=${encodeURIComponent(normalizedQuery)}&rank=${index}&k=${topK}`,
          text: hitText(hit, normalizedQuery, index)
        }));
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
