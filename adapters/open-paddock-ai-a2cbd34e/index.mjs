const ADAPTER_ID = 'open-paddock-ai-a2cbd34e';

const TOOL = {
  searchVenues: 'open_paddock_ai_search_venues',
  getVenue: 'open_paddock_ai_get_venue',
  compareVenues: 'open_paddock_ai_compare_venues'
};

function fail(message, code) {
  return Object.assign(new Error(message), code ? { code } : {});
}

function decodePart(value) {
  if (!value) throw fail('地址片段为空', 'OBJECT_INVALID_REF');
  try {
    return decodeURIComponent(value);
  } catch {
    throw fail('地址编码无效', 'OBJECT_INVALID_REF');
  }
}

function parseVenue(address) {
  const m = /^venue=([^/]+)$/.exec(address);
  if (!m) return null;
  return { key: decodePart(m[1]) };
}

function parseTrack(address) {
  const m = /^music-track=([^/]+)\/([^/]+)$/.exec(address);
  if (!m) return null;
  return { venueKey: decodePart(m[1]), layoutKey: decodePart(m[2]) };
}

function parseRoute(address) {
  const m = /^route=(.+)$/.exec(address);
  if (!m) return null;
  const parts = m[1].split(',').map(decodePart);
  const valid = parts.length >= 2 && parts.length <= 8 && parts.every(Boolean);
  if (!valid) throw fail('路线需要 2 至 8 个场地', 'OBJECT_INVALID_REF');
  return { keys: parts };
}

async function callTool(ctx, name, args) {
  const res = await ctx.mcp.call(name, args);
  if (res?.isError) {
    const detail = res.content?.map((c) => c.text).filter(Boolean).join(' ');
    throw fail(detail || `上游工具 ${name} 返回错误`);
  }
  return parsePayload(res);
}

function parsePayload(res) {
  if (res?.structuredContent !== undefined && res.structuredContent !== null) {
    return res.structuredContent;
  }
  const block = res?.content?.find?.((c) => c.type === 'text') ?? res?.content?.[0];
  const text = block?.text;
  if (typeof text !== 'string' || !text.trim()) throw fail('上游响应为空');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function fetchVenue(ctx, key) {
  const data = await callTool(ctx, TOOL.getVenue, { venue_id: key });
  if (!data || typeof data !== 'object' || Array.isArray(data) || Object.keys(data).length === 0) {
    throw fail('未找到场地', 'OBJECT_NOT_FOUND');
  }
  return data;
}

function slugify(value) {
  return String(value)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function findLayouts(node, depth = 0) {
  if (!node || typeof node !== 'object' || Array.isArray(node) || depth > 4) return null;
  for (const key of ['track_layouts', 'layouts', 'tracks', 'circuits']) {
    const value = node[key];
    if (Array.isArray(value) && value.some((item) => item && typeof item === 'object')) return value;
  }
  for (const value of Object.values(node)) {
    const found = findLayouts(value, depth + 1);
    if (found) return found;
  }
  return null;
}

function layoutMatches(layout, key) {
  const target = slugify(key);
  return ['id', 'layout_id', 'track_layout_id', 'slug', 'name', 'title'].some((field) => {
    const value = layout?.[field];
    return value !== undefined && value !== null &&
      (String(value) === key || slugify(value) === target);
  });
}

function fullRef(type, encodedValue) {
  return `${ADAPTER_ID}@${type}=${encodedValue}`;
}

async function resolveTrack(ctx, parsed) {
  const venue = await fetchVenue(ctx, parsed.venueKey);
  const layouts = findLayouts(venue);
  const layout = layouts?.find((item) => layoutMatches(item, parsed.layoutKey));
  if (!layout) throw fail('未在该场地找到对应赛道布局', 'OBJECT_NOT_FOUND');
  return {
    type: 'music-track',
    data: layout,
    links: {
      venue: {
        ref: fullRef('venue', encodeURIComponent(parsed.venueKey)),
        text: venue.name ?? venue.title ?? parsed.venueKey
      }
    }
  };
}

async function resolveRoute(ctx, parsed) {
  const data = await callTool(ctx, TOOL.compareVenues, {
    venue_ids: parsed.keys,
    optimize_route: true
  });
  if (!data || typeof data !== 'object') throw fail('路线比较结果为空');
  return { type: 'route', data };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw fail('地址无效', 'OBJECT_INVALID_REF');
  const venue = parseVenue(address);
  if (venue) {
    return { type: 'venue', data: await fetchVenue(ctx, venue.key) };
  }
  const track = parseTrack(address);
  if (track) return resolveTrack(ctx, track);
  const route = parseRoute(address);
  if (route) return resolveRoute(ctx, route);
  throw fail('未知地址', 'OBJECT_INVALID_REF');
}

function pickArray(node, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 3) return null;
  for (const key of ['venues', 'results', 'items', 'matches', 'data']) {
    const value = node[key];
    if (Array.isArray(value) && value.length > 0) return value;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const found = pickArray(value, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

function venueKeyOf(item) {
  for (const field of ['slug', 'venue_id', 'id', 'venueId', 'key']) {
    const value = item?.[field];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number') return String(value);
  }
  return null;
}

function venueText(item) {
  const parts = [
    item?.name ?? item?.title,
    item?.city,
    item?.state ?? item?.region,
    item?.country,
    item?.category
  ].filter((v) => typeof v === 'string' && v.trim()).map((v) => v.trim());
  const text = parts.join(' · ').replace(/\s+/g, ' ').trim();
  return text || '赛车场地';
}

function mapVenueResults(items, limit) {
  const results = [];
  for (const item of items) {
    const key = venueKeyOf(item);
    if (!key) continue;
    results.push({
      ref: fullRef('venue', encodeURIComponent(key)),
      text: venueText(item)
    });
    if (results.length >= limit) break;
  }
  return results;
}

export const engine = {
  id: 'gateway.search:open-paddock-ai-a2cbd34e',
  group: 'gateway.search',
  name: 'open-paddock-ai-a2cbd34e',
  displayName: 'Open Paddock.ai 场地搜索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['Road America', 'Texas motor speedway venues', 'near airport MKE race tracks']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = typeof query === 'string' ? query.trim() : '';
        if (!q) throw new Error('搜索词不能为空');
        if (options?.signal?.aborted) throw new Error('搜索已取消');
        const payload = await callTool(ctx, TOOL.searchVenues, { query: q });
        const items = pickArray(payload) ?? [];
        const limit = Math.max(1, Math.min(Number(options?.recallLimit) || 10, 25));
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: mapVenueResults(items, limit)
        };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: err?.message || '场地搜索失败' }
        };
      }
    }
  }
};
