const LIMIT_MAX = 50;
const LEAD_KEYS = new Set(['since', 'limit', 'tier', 'status', 'intent_type', 'platform']);
const ENUMS = {
  since: new Set(['24h', '7d', '30d']),
  tier: new Set(['all', 'hot_lead', 'worth_engaging']),
  status: new Set(['all', 'replied']),
  intent_type: new Set(['pain', 'question', 'switching'])
};
const PLATFORM_RE = /^[A-Za-z0-9][A-Za-z0-9 ._:-]{0,63}$/;
const BRAND_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;

function refError(message, code = 'OBJECT_INVALID_REF') {
  return Object.assign(new Error(message), { code });
}

function parsePairs(raw) {
  const out = Object.create(null);
  for (const [key, value] of new URLSearchParams(raw)) {
    if (!value || Object.prototype.hasOwnProperty.call(out, key)) {
      throw refError(`参数为空或重复：${key}`);
    }
    out[key] = value;
  }
  return out;
}

function assertKeys(params, allowed) {
  for (const key of Object.keys(params)) {
    if (!allowed.has(key)) throw refError(`不支持的参数：${key}`);
  }
}

function parseLimit(value) {
  if (typeof value !== 'string' || !/^\d{1,2}$/.test(value)) {
    throw refError('limit 必须是 1-50 的整数');
  }
  const limit = Number(value);
  if (limit < 1 || limit > LIMIT_MAX) throw refError('limit 必须是 1-50 的整数');
  return limit;
}

function requireEnum(key, value) {
  if (!ENUMS[key] || !ENUMS[key].has(value)) throw refError(`${key} 不受支持：${value}`);
  return value;
}

function parseToken(name, value, pattern) {
  if (typeof value !== 'string' || !pattern.test(value)) throw refError(`${name} 格式无效`);
  return value;
}

function parseNews(raw) {
  const q = parsePairs(raw);
  assertKeys(q, LEAD_KEYS);
  if (!q.since) throw refError('缺少 since 参数');
  const params = {
    since: requireEnum('since', q.since),
    limit: parseLimit(q.limit)
  };
  for (const key of ['tier', 'status', 'intent_type']) {
    if (q[key] !== undefined) params[key] = requireEnum(key, q[key]);
  }
  if (q.platform !== undefined) params.platform = parseToken('platform', q.platform, PLATFORM_RE);
  return params;
}

function parseProduct(raw) {
  if (raw === 'all') return { mode: 'all' };
  const match = /^brand_id=(.+)$/.exec(raw);
  if (!match) throw refError('product 地址应为 all 或 brand_id=<brand_id>');
  return { mode: 'brand', brandId: parseToken('brand_id', match[1], BRAND_RE) };
}

function summarizeResult(result) {
  const raw = result && typeof result === 'object'
    ? (result.content ?? result.structuredContent ?? '')
    : result;
  const text = typeof raw === 'string' ? raw : JSON.stringify(raw ?? '');
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

function upstreamError(result) {
  const text = summarizeResult(result);
  if (/\b(?:invalid_token|unauthorized|api_plan_required|auth_required|forbidden)\b|\b40[13]\b/i.test(text)) {
    return refError(`Needle 需要有效授权或 API Key：${text}`, 'OBJECT_AUTH_REQUIRED');
  }
  return refError(`Needle 上游读取失败：${text}`, 'OBJECT_UPSTREAM_ERROR');
}

function firstText(content) {
  if (!Array.isArray(content)) return '';
  const part = content.find(item => item && item.type === 'text' && typeof item.text === 'string');
  return part ? part.text : '';
}

function readPayload(result) {
  if (!result || result.isError) throw upstreamError(result);
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = firstText(result.content);
  if (!text) throw refError('Needle 返回空响应', 'OBJECT_UPSTREAM_INVALID');
  try {
    return JSON.parse(text);
  } catch {
    throw refError('Needle 返回内容不是 JSON', 'OBJECT_UPSTREAM_INVALID');
  }
}

function extractArray(payload, key) {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === 'object' && Array.isArray(payload[key])) return payload[key];
  throw refError(`Needle 响应缺少 ${key} 数组`, 'OBJECT_UPSTREAM_INVALID');
}

function ensureObjectRows(rows, key) {
  if (!rows.every(row => row && typeof row === 'object' && !Array.isArray(row))) {
    throw refError(`Needle 响应中的 ${key} 包含非对象记录`, 'OBJECT_UPSTREAM_INVALID');
  }
  return rows;
}

async function resolveNews(raw, ctx) {
  const params = parseNews(raw);
  const result = await ctx.mcp.call('needle_get_leads', params);
  const payload = readPayload(result);
  const leads = ensureObjectRows(extractArray(payload, 'leads'), 'leads');
  return {
    type: 'news',
    data: {
      view: 'leads',
      query: params,
      leads,
      returned: leads.length
    }
  };
}

async function resolveProduct(raw, ctx) {
  const spec = parseProduct(raw);
  const result = await ctx.mcp.call('needle_list_brands', {});
  const payload = readPayload(result);
  const brands = ensureObjectRows(extractArray(payload, 'brands'), 'brands');
  if (spec.mode === 'all') {
    return {
      type: 'product',
      data: {
        view: 'catalog',
        brands,
        returned: brands.length
      }
    };
  }
  const matches = brands.filter(brand => brand.brand_id === spec.brandId);
  if (matches.length === 0) throw refError(`未找到 brand_id=${spec.brandId}`, 'OBJECT_NOT_FOUND');
  if (matches.length > 1) throw refError(`brand_id=${spec.brandId} 不唯一`, 'OBJECT_UPSTREAM_INVALID');
  return {
    type: 'product',
    data: {
      view: 'product',
      brand: matches[0]
    }
  };
}

const HANDLERS = {
  news: resolveNews,
  product: resolveProduct
};

export async function resolve(address, _options, ctx) {
  if (!ctx?.mcp || typeof ctx.mcp.call !== 'function') {
    throw refError('网关未提供 ctx.mcp.call', 'OBJECT_UPSTREAM_ERROR');
  }
  const match = /^([a-z]+)=(.+)$/.exec(String(address || ''));
  const handler = match && HANDLERS[match[1]];
  if (!handler) throw refError('地址应为 news=... 或 product=all|brand_id=<brand_id>');
  return handler(match[2], ctx);
}
