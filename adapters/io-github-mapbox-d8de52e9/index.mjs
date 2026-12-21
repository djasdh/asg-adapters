const ADAPTER_ID = 'io-github-mapbox-d8de52e9';
const SOURCE_SEARCH = 'mapbox_d8de52e9_search';
const SOURCE_REVERSE = 'mapbox_d8de52e9_reverse';
const SOURCE_DIRECTIONS = 'mapbox_d8de52e9_directions';
const PROFILES = new Set(['driving-traffic', 'driving', 'walking', 'cycling']);
const AUTH_PATTERN = /401|unauthori[sz]ed|access token|invalid token|forbidden/i;
const NOT_FOUND_PATTERN = /not found|no results|no route|unable to (?:find|geocode)/i;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isValidCoordinate(longitude, latitude) {
  return longitude >= -180 && longitude <= 180 && latitude >= -90 && latitude <= 90;
}

function formatCoordinate(value) {
  return Number(value.toFixed(6)).toString();
}

function placeRef(longitude, latitude) {
  return `${ADAPTER_ID}@place=${formatCoordinate(longitude)},${formatCoordinate(latitude)}`;
}

function textContent(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  for (const part of content) {
    if (part?.type === 'text' && typeof part.text === 'string') return part.text;
  }
  return '';
}

function upstreamError(result) {
  const message = oneLine(textContent(result)) || '上游未提供错误详情';
  if (AUTH_PATTERN.test(message)) {
    return fail('Mapbox 访问令牌无效或缺少所需权限', 'OBJECT_AUTH_REQUIRED');
  }
  if (NOT_FOUND_PATTERN.test(message)) {
    return fail(`上游未找到结果: ${message.slice(0, 200)}`, 'OBJECT_NOT_FOUND');
  }
  return fail(`上游调用失败: ${message.slice(0, 200)}`, 'OBJECT_UPSTREAM_ERROR');
}

function parseJsonText(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游返回了无法解析的内容', 'OBJECT_UPSTREAM_ERROR');
  }
}

function payload(result) {
  if (result?.isError) throw upstreamError(result);
  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object') return structured;
  const text = textContent(result);
  if (!text.trim()) throw fail('上游响应为空', 'OBJECT_UPSTREAM_ERROR');
  return parseJsonText(text);
}

function findArray(root, keys) {
  if (Array.isArray(root)) return root;
  const queue = [root];
  for (let level = 0; level < 4; level += 1) {
    const node = queue.shift();
    if (!node || typeof node !== 'object') continue;
    const match = keys.map((key) => node[key]).find(Array.isArray);
    if (match) return match;
    queue.push(node.data, node.result);
  }
  return null;
}

async function callFirst(ctx, source, variants, signal) {
  let lastError = fail('上游调用失败', 'OBJECT_UPSTREAM_ERROR');
  for (const args of variants) {
    try {
      const result = await ctx.mcp.call(source, args, { signal });
      if (result?.isError) throw upstreamError(result);
      return result;
    } catch (error) {
      lastError = error;
      if (error?.code === 'OBJECT_AUTH_REQUIRED') throw error;
    }
  }
  throw lastError;
}

function parseCoordinatePair(text) {
  const match = /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(text);
  if (!match) return null;
  const longitude = Number(match[1]);
  const latitude = Number(match[2]);
  if (!isValidCoordinate(longitude, latitude)) return null;
  return { longitude, latitude };
}

function parsePlaceRef(address) {
  if (!address.startsWith('place=')) return null;
  const point = parseCoordinatePair(address.slice('place='.length));
  return point ? [point.longitude, point.latitude] : null;
}

function parseRouteRef(address) {
  const match = /^route=([a-z-]+)\/([^/]+)$/.exec(address);
  if (!match || !PROFILES.has(match[1])) return null;
  const parts = match[2].split(';');
  if (parts.length !== 2) return null;
  const points = parts.map(parseCoordinatePair);
  if (points.some((point) => point === null)) return null;
  return { profile: match[1], points };
}

function featurePoint(feature) {
  const coordinates = feature?.geometry?.coordinates;
  if (Array.isArray(coordinates) && isFiniteNumber(coordinates[0]) && isFiniteNumber(coordinates[1])) {
    return [coordinates[0], coordinates[1]];
  }
  const point = feature?.properties?.coordinates;
  if (isFiniteNumber(point?.longitude) && isFiniteNumber(point?.latitude)) {
    return [point.longitude, point.latitude];
  }
  return null;
}

function featureText(feature, point) {
  const properties = feature?.properties ?? {};
  const name = oneLine(properties.name ?? properties.name_preferred ?? properties.full_address ?? '地点');
  const address = oneLine(properties.full_address ?? properties.place_formatted ?? '');
  const detail = address && address !== name ? address : '';
  const kind = oneLine(properties.feature_type ?? '');
  const location = `${formatCoordinate(point[0])},${formatCoordinate(point[1])}`;
  return [name, detail, kind, location].filter(Boolean).join(' | ');
}

function searchHit(feature) {
  if (!feature || typeof feature !== 'object') return null;
  const point = featurePoint(feature);
  if (!point) return null;
  return { ref: placeRef(point[0], point[1]), text: featureText(feature, point) };
}

function firstFeature(root) {
  const features = findArray(root, ['features', 'results']);
  if (features) return features[0] ?? null;
  if (root?.type === 'Feature' || root?.properties) return root;
  return null;
}

async function resolvePlace(point, signal, ctx) {
  const [longitude, latitude] = point;
  const variants = [
    { longitude, latitude },
    { coordinates: { longitude, latitude } },
    { coordinates: [longitude, latitude] },
    { point: { longitude, latitude } },
  ];
  const result = await callFirst(ctx, SOURCE_REVERSE, variants, signal);
  const feature = firstFeature(payload(result));
  if (!feature) throw fail('该坐标附近未找到地点', 'OBJECT_NOT_FOUND');
  return { type: 'place', data: { longitude, latitude, feature } };
}

async function resolveRoute(route, signal, ctx) {
  const [origin, destination] = route.points;
  const variants = [
    { coordinates: route.points, profile: route.profile },
    { coordinates: route.points.map((point) => [point.longitude, point.latitude]), profile: route.profile },
    { origin, destination, profile: route.profile },
  ];
  const result = await callFirst(ctx, SOURCE_DIRECTIONS, variants, signal);
  const root = payload(result);
  const routes = findArray(root, ['routes']);
  if (!routes || routes.length === 0) throw fail('未找到可用路线方案', 'OBJECT_NOT_FOUND');
  const waypoints = Array.isArray(root?.waypoints) ? root.waypoints : [];
  return {
    type: 'route',
    data: { profile: route.profile, origin, destination, routes, waypoints },
    links: {
      origin: { ref: placeRef(origin.longitude, origin.latitude), text: '起点' },
      destination: { ref: placeRef(destination.longitude, destination.latitude), text: '终点' },
    },
  };
}

export async function resolve(address, options, ctx) {
  if (typeof address !== 'string') throw fail('未知地址', 'OBJECT_INVALID_REF');
  const signal = options?.signal;
  const point = parsePlaceRef(address);
  if (point) return resolvePlace(point, signal, ctx);
  const route = parseRouteRef(address);
  if (route) return resolveRoute(route, signal, ctx);
  throw fail('未知地址', 'OBJECT_INVALID_REF');
}

function clampLimit(value, fallback) {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(1, Math.min(10, Math.floor(value)));
}

async function runSearch(query, options, ctx) {
  const startedAt = Date.now();
  try {
    const q = oneLine(query);
    if (!q) throw fail('查询不能为空', 'OBJECT_INVALID_REF');
    const limit = clampLimit(options?.recallLimit, 5);
    const variants = [
      { q, limit },
      { q },
      { query: q, limit },
      { query: q },
    ];
    const result = await callFirst(ctx, SOURCE_SEARCH, variants, options?.signal);
    const features = findArray(payload(result), ['features', 'results']);
    if (!features) throw fail('上游响应缺少地点列表', 'OBJECT_UPSTREAM_ERROR');
    const results = features.map(searchHit).filter(Boolean).slice(0, limit);
    return { ok: true, latencyMs: Date.now() - startedAt, results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: { kind: 'api', message: error?.message ?? '搜索失败' },
    };
  }
}

export const engine = {
  id: 'gateway.search:io-github-mapbox-d8de52e9',
  group: 'gateway.search',
  name: 'mapbox',
  displayName: 'Mapbox 地点搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['上海外滩', 'coffee near Times Square'],
    },
  ],
  runtime: {
    kind: 'search',
    search: runSearch,
  },
};
