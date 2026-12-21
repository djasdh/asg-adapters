const ADAPTER = 'mapexporter-google-maps-b9a0225c';
const ENGINE_ID = `gateway.search:${ADAPTER}`;
const TOOL_SEARCH = 'search_places';
const TOOL_REVIEWS = 'list_reviews';
const TOOL_PHOTOS = 'list_photos';
const MAX_QUERY_LENGTH = 300;
const MAX_PAGES = 10;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function invalid(message = '地址格式无效') {
  return fail(message, 'OBJECT_INVALID_REF');
}

function oneLine(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function normalizeQuery(value, label = '查询') {
  const query = oneLine(typeof value === 'string' ? value : '');
  if (!query) throw invalid(`${label}不能为空`);
  if (query.length > MAX_QUERY_LENGTH) {
    throw invalid(`${label}超过 ${MAX_QUERY_LENGTH} 个字符`);
  }
  return query;
}

function decodeQuery(raw) {
  let decoded;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    throw invalid('查询部分的 URI 编码无效');
  }
  return normalizeQuery(decoded);
}

function numberPart(part, key) {
  if (typeof part !== 'string' || !part.startsWith(`${key}=`)) {
    throw invalid(`缺少 ${key} 参数`);
  }
  const raw = part.slice(key.length + 1);
  if (!/^\d{1,5}$/.test(raw)) throw invalid(`${key} 必须是非负整数`);
  return Number(raw);
}

function pagePart(part) {
  const pages = numberPart(part, 'pg');
  if (pages < 1 || pages > MAX_PAGES) {
    throw invalid(`pg 必须在 1–${MAX_PAGES} 之间`);
  }
  return pages;
}

function parseMapParts(parts) {
  if (parts.length !== 2) {
    throw invalid('地图地址格式应为 map=<查询>|pg=<页数>');
  }
  return { kind: 'map', q: decodeQuery(parts[0]), pg: pagePart(parts[1]) };
}

function parsePlaceParts(parts) {
  if (parts.length !== 3) {
    throw invalid('地点地址格式应为 place=<查询>|i=<序号>|pg=<页数>');
  }
  return {
    kind: 'place',
    q: decodeQuery(parts[0]),
    placeIndex: numberPart(parts[1], 'i'),
    pg: pagePart(parts[2])
  };
}

function parseListParts(parts, kind) {
  if (parts.length !== 4) {
    throw invalid(`${kind} 地址格式应为 ${kind}=<查询>|i=<地点序号>|r=<结果序号>|pg=<页数>`);
  }
  return {
    kind,
    q: decodeQuery(parts[0]),
    placeIndex: numberPart(parts[1], 'i'),
    itemIndex: numberPart(parts[2], 'r'),
    pg: pagePart(parts[3])
  };
}

const PARSERS = Object.freeze(
  Object.assign(Object.create(null), {
    map: parseMapParts,
    place: parsePlaceParts,
    review: parts => parseListParts(parts, 'review'),
    image: parts => parseListParts(parts, 'image')
  })
);

function parseRef(address) {
  if (typeof address !== 'string') throw invalid();
  const separator = address.indexOf('=');
  if (separator < 1) throw invalid();
  const kind = address.slice(0, separator);
  const parser = PARSERS[kind];
  if (typeof parser !== 'function') throw invalid(`不支持的地址类型：${kind}`);
  return parser(address.slice(separator + 1).split('|'));
}

function mapRef(q, pg) {
  return `${ADAPTER}@map=${encodeURIComponent(q)}|pg=${pg}`;
}

function placeRef(q, index, pg) {
  return `${ADAPTER}@place=${encodeURIComponent(q)}|i=${index}|pg=${pg}`;
}

function childRef(kind, q, placeIndex, itemIndex, pg) {
  return `${ADAPTER}@${kind}=${encodeURIComponent(q)}|i=${placeIndex}|r=${itemIndex}|pg=${pg}`;
}

function contentText(result) {
  const content = result?.content;
  if (!Array.isArray(content)) return '';
  const textPart = content.find(part => part?.type === 'text' && typeof part.text === 'string');
  return textPart ? textPart.text : '';
}

function toolError(result) {
  const text = contentText(result);
  const message = oneLine(text) || '上游工具返回错误';
  const authPattern = /unauthori[sz]ed|forbidden|api[\s_-]?key|invalid key|missing key|\b401\b|\b403\b/i;
  const code = authPattern.test(text) ? 'OBJECT_AUTH_REQUIRED' : undefined;
  return fail(message.slice(0, 500), code);
}

function decodeResult(result) {
  if (result?.isError) throw toolError(result);
  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object') return structured;
  const text = contentText(result);
  if (!text) throw fail('上游返回为空');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw fail('上游返回不是有效 JSON');
  }
  if (!data || typeof data !== 'object') throw fail('上游返回 JSON 不是对象');
  return data;
}

async function callTool(ctx, name, args) {
  return decodeResult(await ctx.mcp.call(name, args));
}

function listFrom(data, key, tool) {
  if (!Array.isArray(data[key])) {
    throw fail(`上游 ${tool} 返回缺少 ${key} 数组`);
  }
  return data[key];
}

function pickAt(list, index, label) {
  if (index >= list.length) {
    throw fail(`${label}序号 ${index} 超出上游本次返回范围`, 'OBJECT_NOT_FOUND');
  }
  return list[index];
}

function placeText(place) {
  if (!place || typeof place !== 'object') return 'Google Maps 地点';
  const bits = [
    oneLine(place.name),
    ratingText(place),
    oneLine(place.full_address)
  ].filter(Boolean);
  return (bits.join(' · ') || oneLine(place.fid) || 'Google Maps 地点').slice(0, 500);
}

function ratingText(place) {
  if (typeof place.average_rating !== 'number' || !Number.isFinite(place.average_rating)) {
    return '';
  }
  const count = Number.isFinite(place.review_count) ? ` (${place.review_count})` : '';
  return `${place.average_rating}★${count}`;
}

function searchText(place) {
  const bits = [placeText(place)];
  if (place && typeof place === 'object') {
    const phone = oneLine(place.phone);
    const website = oneLine(place.website);
    if (phone) bits.push(phone);
    if (website) bits.push(website);
  }
  return bits.filter(Boolean).join(' · ').slice(0, 500);
}

async function searchPlaces(ctx, q, pg) {
  const data = await callTool(ctx, TOOL_SEARCH, { q, page: pg });
  return {
    places: listFrom(data, 'places', TOOL_SEARCH),
    partial: data.partial === true,
    warnings: Array.isArray(data.warnings) ? data.warnings.map(oneLine).filter(Boolean) : []
  };
}

async function placeFromSearch(ctx, q, pg, index) {
  const result = await searchPlaces(ctx, q, pg);
  return { place: pickAt(result.places, index, '地点'), result };
}

function requireFid(place) {
  const fid = place?.fid;
  if (typeof fid !== 'string' || !fid) {
    throw fail('上游地点记录缺少 fid，无法读取关联数据');
  }
  return fid;
}

async function resolveMap(ctx, ref) {
  const { places, partial, warnings } = await searchPlaces(ctx, ref.q, ref.pg);
  const items = places.map((place, index) => ({
    ref: placeRef(ref.q, index, ref.pg),
    text: placeText(place)
  }));
  return {
    type: 'map',
    data: {
      query: ref.q,
      pages: ref.pg,
      partial,
      warnings,
      items
    }
  };
}

async function resolvePlace(ctx, ref) {
  const { place } = await placeFromSearch(ctx, ref.q, ref.pg, ref.placeIndex);
  return { type: 'place', data: place };
}

async function resolveReview(ctx, ref) {
  const { place } = await placeFromSearch(ctx, ref.q, ref.pg, ref.placeIndex);
  const data = await callTool(ctx, TOOL_REVIEWS, { fid: requireFid(place) });
  const reviews = listFrom(data, 'reviews', TOOL_REVIEWS);
  return {
    type: 'review',
    data: pickAt(reviews, ref.itemIndex, '评价'),
    links: {
      place: {
        ref: placeRef(ref.q, ref.placeIndex, ref.pg),
        text: placeText(place)
      }
    }
  };
}

async function resolveImage(ctx, ref) {
  const { place } = await placeFromSearch(ctx, ref.q, ref.pg, ref.placeIndex);
  const data = await callTool(ctx, TOOL_PHOTOS, { fid: requireFid(place) });
  const photos = listFrom(data, 'photos', TOOL_PHOTOS);
  return {
    type: 'image',
    data: pickAt(photos, ref.itemIndex, '照片'),
    links: {
      place: {
        ref: placeRef(ref.q, ref.placeIndex, ref.pg),
        text: placeText(place)
      }
    }
  };
}

export async function resolve(address, _options, ctx) {
  const ref = parseRef(address);
  if (ref.kind === 'map') return resolveMap(ctx, ref);
  if (ref.kind === 'place') return resolvePlace(ctx, ref);
  if (ref.kind === 'review') return resolveReview(ctx, ref);
  return resolveImage(ctx, ref);
}

function recallLimit(options) {
  const raw = Number(options?.recallLimit);
  if (!Number.isFinite(raw) || raw <= 0) return 10;
  return Math.min(Math.floor(raw), 50);
}

function searchError(error, startedAt) {
  const code = error?.code;
  let kind = 'api';
  if (code === 'OBJECT_AUTH_REQUIRED') kind = 'auth';
  if (code === 'OBJECT_INVALID_REF') kind = 'validation';
  return {
    ok: false,
    latencyMs: Date.now() - startedAt,
    error: {
      kind,
      message: (oneLine(error?.message) || '搜索失败').slice(0, 500)
    }
  };
}

export const engine = {
  id: ENGINE_ID,
  group: 'gateway.search',
  name: 'mapexporter',
  displayName: 'MapExporter Google Maps 地点搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['pizza in Brooklyn', 'coffee shop in Portland', 'dentists in Austin']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      try {
        const q = normalizeQuery(query, '搜索关键词');
        const { places } = await searchPlaces(ctx, q, 1);
        const results = places.slice(0, recallLimit(options)).map((place, index) => ({
          ref: placeRef(q, index, 1),
          text: searchText(place)
        }));
        return { ok: true, latencyMs: Date.now() - startedAt, results };
      } catch (error) {
        return searchError(error, startedAt);
      }
    }
  }
};
