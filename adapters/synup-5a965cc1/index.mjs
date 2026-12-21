const ADAPTER = 'synup-5a965cc1';

const S_LIST_LOCATIONS = 'synup_5a965cc1_list_locations';
const S_GET_LOCATION = 'synup_5a965cc1_get_location_by_id';
const S_LISTING_OVERVIEW = 'synup_5a965cc1_get_location_listing_overview';
const S_LIST_REVIEWS = 'synup_5a965cc1_list_reviews';
const S_LIST_POSTS = 'synup_5a965cc1_list_posts';

function makeError(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function messageOf(error) {
  if (error && typeof error.message === 'string' && error.message) return error.message;
  if (error == null) return '未知错误';
  return String(error);
}

function upstreamError(message) {
  const text = message || '上游调用失败';
  const lower = text.toLowerCase();
  if (/sign.?in|oauth|unauthor|authenticat|401/.test(lower)) {
    return makeError(text, 'OBJECT_AUTH_REQUIRED');
  }
  if (/not found|404/.test(lower)) {
    return makeError(text, 'OBJECT_NOT_FOUND');
  }
  return makeError(text, 'OBJECT_UPSTREAM_ERROR');
}

function mcpText(result) {
  if (!result) return '';
  if (!Array.isArray(result.content)) return '';
  let out = '';
  for (const item of result.content) {
    if (item && typeof item.text === 'string') out += `${item.text}\n`;
  }
  return out.trim();
}

function parseText(text) {
  if (!text) throw makeError('上游未返回内容', 'OBJECT_UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    throw makeError('上游返回内容不是 JSON', 'OBJECT_UPSTREAM_ERROR');
  }
}

async function callData(ctx, source, args) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    throw upstreamError(messageOf(error));
  }
  if (result?.isError) throw upstreamError(mcpText(result));
  if (result?.structuredContent != null) return result.structuredContent;
  return parseText(mcpText(result));
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function wrappedData(data) {
  if (!data || typeof data !== 'object') return null;
  return data.data ?? data.result ?? null;
}

function firstArray(obj, keys) {
  if (!obj || typeof obj !== 'object') return null;
  for (const key of keys) {
    if (Array.isArray(obj[key])) return obj[key];
  }
  return null;
}

function listFrom(data, keys) {
  const direct = firstArray(data, keys);
  if (direct) return direct;
  const wrapped = wrappedData(data);
  const inner = firstArray(wrapped, keys);
  if (inner) return inner;
  if (Array.isArray(wrapped)) return wrapped;
  const items = firstArray(data, ['items']);
  if (items) return items;
  return firstArray(wrapped, ['items']);
}

function firstObject(obj, keys) {
  if (!isRecord(obj)) return null;
  for (const key of keys) {
    if (isRecord(obj[key])) return obj[key];
  }
  return null;
}

function unwrapRecord(data, keys) {
  const direct = firstObject(data, keys);
  if (direct) return direct;
  const wrapped = wrappedData(data);
  const inner = firstObject(wrapped, keys);
  if (inner) return inner;
  if (isRecord(wrapped)) return wrapped;
  return data;
}

function scalar(obj, keys) {
  if (!isRecord(obj)) return null;
  for (const key of keys) {
    const value = obj[key];
    if (value == null) continue;
    if (typeof value === 'object') continue;
    const text = String(value).trim();
    if (text) return text;
  }
  return null;
}

function recordId(record) {
  const direct = scalar(record, [
    'id',
    '_id',
    'locationId',
    'location_id',
    'reviewId',
    'review_id',
    'postId',
    'post_id'
  ]);
  if (direct) return direct;
  return scalar(record?.location, ['id', '_id']);
}

function clientIdOf(location) {
  const direct = scalar(location, ['clientId', 'client_id']);
  if (direct) return direct;
  const client = firstObject(location, ['client']);
  return scalar(client, ['id', '_id', 'clientId', 'client_id']);
}

function queryText(query) {
  if (typeof query !== 'string') return '';
  return query.replace(/\s+/g, ' ').trim();
}

function clean(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim();
}

function firstText(...values) {
  for (const value of values) {
    const text = clean(value);
    if (text) return text;
  }
  return '';
}

function addressText(address) {
  if (typeof address === 'string') return clean(address);
  if (!isRecord(address)) return '';
  const parts = [];
  for (const key of ['line1', 'line2', 'street', 'city', 'state', 'postalCode', 'zip', 'country']) {
    const text = clean(address[key]);
    if (text) parts.push(text);
  }
  return parts.join(', ');
}

function locationText(location) {
  const name = firstText(
    location?.name,
    location?.locationName,
    location?.businessName,
    location?.title
  );
  const address = addressText(location?.address);
  const status = firstText(location?.status, location?.listingStatus);
  const title = name || '未命名地点';
  return [title, address, status].filter(Boolean).join(' · ');
}

function linkFor(type, id, text) {
  return {
    ref: `${ADAPTER}@${type}=${encodeURIComponent(id)}`,
    text
  };
}

function relatedLinks(locationId) {
  return {
    listing: linkFor('listing', locationId, '地点刊登概览'),
    reviews: linkFor('review', locationId, '地点评论页'),
    posts: linkFor('post', locationId, '地点帖子页')
  };
}

async function readLocation(locationId, ctx) {
  const raw = await callData(ctx, S_GET_LOCATION, { locationId });
  const data = unwrapRecord(raw, ['location']);
  if (!isRecord(data)) throw makeError('上游未返回地点档案', 'OBJECT_NOT_FOUND');
  return { type: 'location', data, links: relatedLinks(locationId) };
}

async function readListing(locationId, ctx) {
  const raw = await callData(ctx, S_LISTING_OVERVIEW, { locationId });
  const data = unwrapRecord(raw, ['overview', 'listingOverview', 'listing_overview']);
  if (!data) throw makeError('上游未返回刊登概览', 'OBJECT_NOT_FOUND');
  return {
    type: 'listing',
    data,
    links: { location: linkFor('location', locationId, '地点档案') }
  };
}

async function readReviews(locationId, ctx) {
  const location = await readLocation(locationId, ctx);
  const clientId = clientIdOf(location.data);
  if (!clientId) {
    throw makeError('地点档案缺少 clientId，无法读取评论', 'OBJECT_UPSTREAM_ERROR');
  }
  const raw = await callData(ctx, S_LIST_REVIEWS, { clientId, locationId });
  const reviews = listFrom(raw, ['reviews']);
  if (!reviews) throw makeError('上游未返回评论列表', 'OBJECT_UPSTREAM_ERROR');
  return {
    type: 'review',
    data: { locationId, reviews },
    links: { location: linkFor('location', locationId, '地点档案') }
  };
}

async function readPosts(locationId, ctx) {
  const raw = await callData(ctx, S_LIST_POSTS, { locationId });
  const posts = listFrom(raw, ['posts']);
  if (!posts) throw makeError('上游未返回帖子列表', 'OBJECT_UPSTREAM_ERROR');
  return {
    type: 'post',
    data: { locationId, posts },
    links: { location: linkFor('location', locationId, '地点档案') }
  };
}

function parseRef(address) {
  const text = typeof address === 'string' ? address : '';
  const match = /^(location|listing|review|post)=(.+)$/.exec(text);
  if (!match) throw makeError('未知地址', 'OBJECT_INVALID_REF');
  let id;
  try {
    id = decodeURIComponent(match[2]).trim();
  } catch {
    throw makeError('地址编码无效', 'OBJECT_INVALID_REF');
  }
  if (!id) throw makeError('地址缺少标识', 'OBJECT_INVALID_REF');
  return { type: match[1], id };
}

export async function resolve(address, _options, ctx) {
  const { type, id } = parseRef(address);
  if (type === 'location') return readLocation(id, ctx);
  if (type === 'listing') return readListing(id, ctx);
  if (type === 'review') return readReviews(id, ctx);
  return readPosts(id, ctx);
}

function capResults(results, recallLimit) {
  const limit = Number(recallLimit);
  if (Number.isFinite(limit) && limit > 0) return results.slice(0, limit);
  return results;
}

export const engine = {
  id: 'gateway.search:synup-5a965cc1',
  group: 'gateway.search',
  name: 'synup-5a965cc1',
  displayName: 'Synup 地点',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Bright Smile Dental', 'Austin', 'emergency plumber']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const text = queryText(query);
        if (!text) throw makeError('查询不能为空', 'SEARCH_INVALID_QUERY');
        const raw = await callData(ctx, S_LIST_LOCATIONS, { search: text });
        const locations = listFrom(raw, ['locations']);
        if (!locations) throw makeError('上游未返回地点列表', 'OBJECT_UPSTREAM_ERROR');
        const results = [];
        for (const location of locations) {
          const id = recordId(location);
          if (!id) continue;
          results.push({
            ref: `${ADAPTER}@location=${encodeURIComponent(id)}`,
            text: locationText(location)
          });
        }
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: capResults(results, options?.recallLimit)
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: messageOf(error) }
        };
      }
    }
  }
};
