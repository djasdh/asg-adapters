const ADAPTER = 'heatmapseo-9a594f38';

const SOURCES = Object.freeze({
  findBusiness: 'heatmapseo_find_business',
  getClient: 'heatmapseo_get_client',
  getScan: 'heatmapseo_get_scan',
});

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function classify(message, fallbackCode) {
  const text = String(message || '上游读取失败');
  if (/401|403|unauthorized|forbidden|api key|sign in|authentication|authorization/i.test(text)) {
    return fail(text, 'OBJECT_AUTH_REQUIRED');
  }
  if (/404|not found|no listing|no client|no scan|does not exist/i.test(text)) {
    return fail(text, 'OBJECT_NOT_FOUND');
  }
  return fail(text, fallbackCode);
}

function contentText(result) {
  const content = result && result.content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((item) => item && item.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n');
}

function errorMessage(result) {
  const text = contentText(result).trim();
  return text || '上游读取失败';
}

async function callRead(ctx, source, args, signal) {
  try {
    return await ctx.mcp.call(source, args, { signal });
  } catch (error) {
    if (error && typeof error.code === 'string' && error.code.startsWith('OBJECT_')) throw error;
    throw classify(error && error.message ? error.message : String(error), undefined);
  }
}

function parseJsonLines(text) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    const value = line.trim();
    if (!value.startsWith('{') || !value.endsWith('}')) continue;
    try {
      out.push(JSON.parse(value));
    } catch {
      // 非 JSON 行忽略，交由文本兜底。
    }
  }
  return out;
}

function parseLoose(text) {
  const value = String(text || '').trim();
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    const objects = parseJsonLines(value);
    if (objects.length === 1) return objects[0];
    if (objects.length > 1) return objects;
    return null;
  }
}

function payload(result) {
  if (result && result.isError) throw classify(errorMessage(result), undefined);
  if (result && result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = contentText(result);
  const parsed = parseLoose(text);
  return parsed === null ? { text } : parsed;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function listingsFrom(value) {
  if (Array.isArray(value)) return value.filter(isObject);
  if (!isObject(value)) return [];
  for (const key of ['businesses', 'results', 'listings', 'items', 'data']) {
    if (Array.isArray(value[key])) return value[key].filter(isObject);
  }
  if (value.name || value.placeId || value.cid) return [value];
  return [];
}

function matchesListing(business, kind, key) {
  if (kind === 'placeId') return business.placeId === key;
  if (kind === 'cid') return String(business.cid ?? '') === key;
  return business.id === key || business.name === key;
}

function pickListing(listings, kind, key) {
  const exact = listings.filter((business) => matchesListing(business, kind, key));
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) throw fail('匹配到多个商家，无法确定唯一对象', 'OBJECT_NOT_FOUND');
  if (kind === 'q' && listings.length === 1) return listings[0];
  throw fail('未找到对应商家', 'OBJECT_NOT_FOUND');
}

function businessRef(business, allowQuery = true) {
  if (!isObject(business)) return null;
  if (typeof business.placeId === 'string' && business.placeId) {
    return `${ADAPTER}@business=placeId:${encodeURIComponent(business.placeId)}`;
  }
  if (business.cid !== undefined && business.cid !== null && String(business.cid)) {
    return `${ADAPTER}@business=cid:${encodeURIComponent(String(business.cid))}`;
  }
  if (!allowQuery) return null;
  const key = typeof business.id === 'string' && business.id ? business.id : business.name;
  if (!key) return null;
  return `${ADAPTER}@business=q:${encodeURIComponent(String(key))}`;
}

function listingText(business) {
  const head = [business.name, business.category, business.address]
    .filter((value) => typeof value === 'string' && value.trim())
    .map((value) => value.trim());
  const rating = typeof business.rating === 'number' ? `评分 ${business.rating}` : '';
  const reviews = typeof business.reviews === 'number' ? `${business.reviews} 条评价` : '';
  const id = business.placeId ? `placeId:${business.placeId}` : business.cid ? `cid:${business.cid}` : '';
  return [...head, rating, reviews, id]
    .filter(Boolean)
    .join(' · ')
    .replace(/\s+/g, ' ')
    .slice(0, 1000) || '未命名商家';
}

async function resolveBusiness(address, signal, ctx) {
  const match = /^business=(placeId|cid|q):(.+)$/.exec(address);
  if (!match) throw fail('商家地址格式无效', 'OBJECT_INVALID_REF');
  const kind = match[1];
  let key;
  try {
    key = decodeURIComponent(match[2]);
  } catch {
    throw fail('商家地址编码无效', 'OBJECT_INVALID_REF');
  }
  const result = await callRead(ctx, SOURCES.findBusiness, { query: key.slice(0, 600) }, signal);
  const listings = listingsFrom(payload(result));
  const listing = pickListing(listings, kind, key);
  return { type: 'business', data: listing };
}

function agencyLinks(data) {
  if (!isObject(data)) return undefined;
  const client = isObject(data.client) ? data.client : data;
  const business = isObject(client.business) ? client.business : null;
  const ref = businessRef(business, false);
  if (!ref) return undefined;
  return {
    business: {
      ref,
      text: typeof business.name === 'string' ? business.name : '关联商家',
    },
  };
}

async function resolveAgency(address, signal, ctx) {
  const match = /^agency=(.+)$/.exec(address);
  if (!match) throw fail('客户地址格式无效', 'OBJECT_INVALID_REF');
  let id;
  try {
    id = decodeURIComponent(match[1]);
  } catch {
    throw fail('客户地址编码无效', 'OBJECT_INVALID_REF');
  }
  if (!id) throw fail('客户 ID 不能为空', 'OBJECT_INVALID_REF');
  const result = await callRead(ctx, SOURCES.getClient, { id }, signal);
  const data = payload(result);
  const links = agencyLinks(data);
  return links ? { type: 'agency', data, links } : { type: 'agency', data };
}

async function resolveMap(address, signal, ctx) {
  const match = /^map=([A-Za-z0-9_-]+)$/.exec(address);
  if (!match) throw fail('扫描地址格式无效', 'OBJECT_INVALID_REF');
  const result = await callRead(ctx, SOURCES.getScan, { id: match[1] }, signal);
  const parsed = payload(result);
  const data = isObject(parsed) && isObject(parsed.scan) ? parsed.scan : parsed;
  return { type: 'map', data };
}

export async function resolve(address, { signal } = {}, ctx) {
  if (typeof address !== 'string' || !address) throw fail('未知地址', 'OBJECT_INVALID_REF');
  if (address.startsWith('business=')) return resolveBusiness(address, signal, ctx);
  if (address.startsWith('agency=')) return resolveAgency(address, signal, ctx);
  if (address.startsWith('map=')) return resolveMap(address, signal, ctx);
  throw fail('未知地址', 'OBJECT_INVALID_REF');
}

export const engine = {
  id: 'gateway.search:heatmapseo-9a594f38',
  group: 'gateway.search',
  name: 'heatmapseo-9a594f38',
  displayName: 'HeatmapSEO 商家搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'Radiant Plumbing Austin TX',
        'Sydney Opera House',
      ],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const text = String(query ?? '').trim();
        if (!text) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'api', message: '查询不能为空' },
          };
        }
        const result = await callRead(
          ctx,
          SOURCES.findBusiness,
          { query: text.slice(0, 600) },
          options && options.signal,
        );
        const listings = listingsFrom(payload(result));
        const requested = Number(options && options.recallLimit);
        const limit = Number.isFinite(requested) && requested > 0
          ? Math.min(Math.floor(requested), 50)
          : 10;
        const results = listings
          .slice(0, limit)
          .map((business) => ({
            ref: businessRef(business),
            text: listingText(business),
          }))
          .filter((item) => item.ref);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: 'api',
            message: error && error.message ? error.message : '搜索失败',
          },
        };
      }
    },
  },
};
